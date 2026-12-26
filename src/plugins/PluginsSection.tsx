import { useEffect, useState } from "react";
import { Plug, Plus, Store } from "lucide-react";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { Tag } from "@/components/Tag";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { AppError } from "@/ipc/invoke";
import { cn } from "@/lib/utils";
import { KIT_DETAIL, KIT_FOOT, KIT_PAGE, KitGroup, KitSide, useKitSearch } from "@/libraryPage/kitParts";
import { libraryPageMessages } from "@/libraryPage/messages";
import { EmptyPane, ListRow, SectionActions, SETTING_HINT } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { FoundPlugin } from "./FoundPlugin";
import { PLUGIN_CLIS, type InstalledPlugin, type PluginCli, type PluginsList, type Where } from "./ipc";
import { MarketplacesPage } from "./MarketplacesPage";
import { McpServerLine } from "./McpServerLine";
import { pluginsMessages } from "./messages";
import { differing, isSame, joinInstalled, joinOffered, leadOf, memberOf, type Held, type Listed, type Offered } from "./onePlugin";
import { PluginPage } from "./PluginPage";
import { restartIdle, useStaleAgents } from "./pluginRestart";
import { placeKey, usePlugins, type PluginsEntry } from "./pluginsStore";
import { formatCount, usePluginSearch, type PluginFind } from "./usePluginSearch";

/*
 * The Library's "Plugins" (docs/design/plugins.md), laid out as its other lists: what is installed and what the
 * marketplaces offer, in one list; at the right the page of the chosen one, where it is switched, updated, removed or
 * installed. A plugin is one row, whichever tools have it (`./onePlugin`): a person turns it on or off, installs or removes
 * it as one thing, and each tool's own command does it, with its own checks.
 */

/** What the right side shows. */
type Pane = { kind: "plugin"; members: readonly string[] } | { kind: "found"; offers: readonly Offered[] } | { kind: "marketplaces" } | null;
type Scope = "all" | "installed" | "available";

/** When a list still being read says what takes it so long. */
const LONG_READ_MS = 4000;
const ALL = "*";

export default function PluginsSection() {
  const t = useMessages(pluginsMessages);
  const agents = useAgents((s) => s.agents);
  const agentsLoaded = useAgents((s) => s.loaded);
  const loadAgents = useAgents((s) => s.load);
  const projectId = useProjects((s) => (s.view === "project" ? s.activeId : null));
  const profiles = useAccounts((s) => s.profiles);
  const active = useAccounts((s) => s.active);
  const accountsLoaded = useAccounts((s) => s.loaded);
  useEffect(() => {
    if (!agentsLoaded) void loadAgents().catch(() => undefined);
    void loadAccounts();
    // Once, as the section opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // On screen, the section says a change's problem itself; away, a toast does.
  useEffect(() => {
    usePlugins.setState({ shown: true });
    return () => usePlugins.setState({ shown: false });
  }, []);

  const clis = PLUGIN_CLIS.filter((cli) => isAvailable(agents, cli));
  if (!agentsLoaded || !accountsLoaded) return <EmptyState grace>{t.reading}</EmptyState>;
  if (clis.length === 0)
    return (
      <EmptyPane icon={Plug} title={t.noCliTitle} data-plugins-no-cli="">
        {t.noCli(PLUGIN_CLIS.map((id) => AGENTS[id].label).join(", "))}
      </EmptyPane>
    );
  const account = clis.includes("claude") ? profiles.find((profile) => profile.id === active) : undefined;
  const places = clis.map((cli): Where => ({ cli, projectId, ...(cli === "claude" && account ? { configDir: account.configDir } : {}) }));
  return <Plugins key={places.map(placeKey).join("\n\n")} places={places} account={account?.name} />;
}

/** A list as far as it is read; `where` is undefined for a tool that is not here. */
const useEntry = (where: Where | undefined): PluginsEntry | undefined => usePlugins((s) => (where ? s.byPlace[placeKey(where)] : undefined));

/** `places`: the first is the one whose plugins lead (Claude's, else the only tool here). They never change under the component: they are its key. */
function Plugins({ places, account }: { places: readonly Where[]; account?: string }) {
  const t = useMessages(pluginsMessages);
  const l = useMessages(libraryPageMessages);
  const [first, second] = places as [Where, Where | undefined];
  const entry = useEntry(first);
  const other = useEntry(second);
  const load = usePlugins((s) => s.load);
  const [pane, setPane] = useState<Pane>(null);
  const [marketplace, setMarketplace] = useState<string | null>(null);
  const search = useKitSearch<Scope>("all");
  const { matches, scope } = search;
  useEffect(() => {
    for (const where of places) void load(where);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const list = entry?.list;
  const otherList = other?.list;
  // The marketplace picked holds only while its choice shows: another filter searches them all.
  const from = scope === "available" ? marketplace : null;
  const has = (of: PluginsList | undefined) => (of?.marketplaces.length ?? 0) > 0 && (from === null || of!.marketplaces.some((m) => m.name === from));
  const offers = scope !== "installed";
  const query = search.query.trim();
  const found = usePluginSearch(first, query, from, offers && has(list));
  const foundThere = usePluginSearch(second ?? first, query, from, offers && second !== undefined && has(otherList));

  const asked = usePlugins((s) => s.asked);
  useEffect(() => {
    if (!asked || !list || first.cli !== "claude") return;
    if (list.plugins.some((plugin) => plugin.id === asked.id)) {
      search.reset();
      setPane({ kind: "plugin", members: [`claude:${asked.id}`] });
    } else {
      search.setQuery(asked.name);
      search.setScope("available");
    }
    usePlugins.setState({ asked: null });
    // Once per plugin asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, list, first.cli]);

  const listed: Listed[] = [{ where: first, list }, ...(second ? [{ where: second, list: otherList }] : [])];
  const ones = joinInstalled(listed);
  const inProject = first.projectId !== null;
  const installed = scope === "available" ? [] : ones.filter((one) => one.some(({ plugin }) => matches(plugin.name, plugin.description)));
  const inGroup = (group: InstalledPlugin["group"], on?: boolean) => installed.filter((one) => leadOf(one).plugin.group === group && (on === undefined || leadOf(one).plugin.on === on));
  const groups = [
    { id: "on", label: inProject ? t.groups.on : t.groups.onEverywhere, items: inGroup("here", true) },
    { id: "off", label: inProject ? t.groups.off : t.groups.offEverywhere, items: inGroup("here", false) },
    { id: "elsewhere", label: t.groups.elsewhere, items: inGroup("elsewhere") },
    { id: "builtIn", label: t.groups.builtIn, items: inGroup("builtIn") },
  ];
  // What is not installed yet, in any tool: what is has its own row, which says the tools it is not in.
  const finds = [
    { where: first, find: found, of: list },
    ...(second ? [{ where: second, find: foundThere, of: otherList }] : []),
  ].filter(({ of }) => offers && has(of));
  const offered = joinOffered(listed, (where) => finds.find((one) => one.where === where)?.find.found?.plugins ?? [], ones);
  const searching = finds.some(({ find }) => !find.found && find.error === undefined);
  const chosen = shownPane(pane, ones);
  const nothing = list !== undefined && !searching && installed.length + offered.length === 0;
  const marketplaces = [...new Set([...(list?.marketplaces ?? []), ...(otherList?.marketplaces ?? [])].map((m) => m.name))];
  const noMarketplace = list !== undefined && marketplaces.length === 0;

  const installedRow = (one: Held[]) => {
    const { plugin } = leadOf(one);
    const members = one.map(memberOf);
    const is = chosen?.kind === "plugin" && chosen.members.some((member) => members.includes(member));
    return (
      <li key={members[0]}>
        <ListRow
          chosen={is}
          aria-current={is ? "true" : undefined}
          name={plugin.name}
          // A tool that does not follow the switch: said here too, or "Off here" would not be true.
          nameAside={differing(one).map((other) => {
            const cli = AGENTS[other.where.cli].label;
            return <Tag key={other.where.cli}>{other.plugin.on ? t.onIn(cli) : t.offIn(cli)}</Tag>;
          })}
          summary={bringsLine(plugin, t)}
          data-plugin-row={plugin.id}
          onClick={() => setPane({ kind: "plugin", members })}
        />
      </li>
    );
  };
  const foundRow = (its: Offered[]) => {
    const { plugin } = its[0];
    const members = its.map(memberOf);
    const is = chosen?.kind === "found" && chosen.offers.some((offer) => members.includes(memberOf(offer)));
    return (
      <li key={members[0]}>
        <ListRow
          chosen={is}
          aria-current={is ? "true" : undefined}
          name={plugin.name}
          nameAside={
            plugin.installs !== undefined && (
              <span title={t.installs(formatCount(plugin.installs))} className="shrink-0 font-mono text-xs text-dp-text-3 tabular-nums">
                {formatCount(plugin.installs)}
              </span>
            )
          }
          summary={plugin.description?.trim() || plugin.marketplace}
          data-found={plugin.id}
          onClick={() => setPane({ kind: "found", offers: its })}
        />
      </li>
    );
  };
  const problemOf = (where: Where | undefined, of: PluginsEntry | undefined) => {
    if (!where || of?.status !== "error") return null;
    const cli = AGENTS[where.cli].label;
    const old = of.error instanceof AppError && of.error.kind === "toolsUnavailable";
    return <InlineProblem place="row" title={old ? t.tooOld(cli) : second ? `${t.listFailed}: ${cli}` : t.listFailed} next={old ? t.tooOldNext : t.listNext(cli)} error={of.error} action={{ label: t.retry, onClick: () => void load(where) }} />;
  };
  const searchProblem = (find: PluginFind, of: PluginsList | undefined) => offers && has(of) && find.error !== undefined && <InlineProblem place="row" title={t.searchFailed} error={find.error} action={{ label: t.retry, onClick: find.retry }} />;
  const one = chosen?.kind === "plugin" ? heldBy(ones, chosen.members) : undefined;
  // The other tool of the one on the page, when it has not got it: whether its marketplaces offer it, whatever the list searches.
  const page: readonly (Held | Offered)[] = one ?? (chosen?.kind === "found" ? chosen.offers : []);
  const lacking = page.length > 0 && !(one && leadOf(one).plugin.group === "builtIn") ? listed.find(({ where }) => !page.some((its) => its.where.cli === where.cli)) : undefined;
  const more = useElsewhere(lacking, page[0]);

  return (
    <div className={KIT_PAGE}>
      <SectionActions>
        <Button
          type="button"
          size="sm"
          data-add-plugin
          onClick={() => {
            search.setScope("available");
            document.querySelector<HTMLElement>("[data-kit-search]")?.focus();
          }}
        >
          <Plus data-icon="inline-start" />
          {t.add}
        </Button>
      </SectionActions>
      <KitSide
        label={t.listLabel}
        searchLabel={l.search.plugins}
        search={search}
        scopes={[
          { value: "all", label: l.all },
          { value: "installed", label: l.installed },
          { value: "available", label: l.available },
        ]}
        tools={
          <>
            {account && <p className="truncate px-1 text-xs text-dp-text-3">{t.account(account)}</p>}
            {scope === "available" && marketplaces.length > 0 && (
              <Select value={marketplace ?? ALL} onValueChange={(next) => setMarketplace(next === ALL ? null : next)}>
                <SelectTrigger size="sm" aria-label={t.marketplace} data-find-marketplace className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t.allMarketplaces}</SelectItem>
                  {marketplaces.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </>
        }
        nothing={nothing && !(noMarketplace && offers)}
        foot={
          <ListRow
            chosen={chosen?.kind === "marketplaces"}
            aria-current={chosen?.kind === "marketplaces" ? "true" : undefined}
            icon={Store}
            name={t.marketplaces}
            nameAside={<span className="font-mono text-xs text-dp-text-3 tabular-nums">{marketplaces.length}</span>}
            data-marketplaces-row=""
            onClick={() => setPane({ kind: "marketplaces" })}
          />
        }
      >
        {!list && entry?.status !== "error" && <Reading cli={AGENTS[first.cli].label} />}
        {problemOf(first, entry)}
        {groups.map((group) => (
          <KitGroup key={group.id} id={group.id} label={group.label} items={group.items} row={installedRow} />
        ))}
        {problemOf(second, other)}
        <KitGroup id="available" label={l.available} items={offered} row={foundRow} />
        {offered.length > 0 && found.found && (
          <p role="status" className="px-2 py-1 text-xs text-dp-text-3">
            <Figures text={found.query ? t.matches(found.found.plugins.length, found.found.total) : t.shown(found.found.plugins.length, found.found.total.toLocaleString("en"))} />
          </p>
        )}
        {searching && (
          <EmptyState place="list" grace>
            {t.searching}
          </EmptyState>
        )}
        {searchProblem(found, list)}
        {second && searchProblem(foundThere, otherList)}
        {nothing && query && !noMarketplace && <p className="px-2 text-xs text-dp-text-3">{t.noMatchNext}</p>}
        {noMarketplace && offers && (
          <div data-no-marketplace className="flex flex-col items-start gap-2 px-2 py-3">
            <p className={SETTING_HINT}>{t.noMarketplace}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => setPane({ kind: "marketplaces" })}>
              {t.toMarketplaces}
            </Button>
          </div>
        )}
      </KitSide>
      <div className={KIT_DETAIL}>
        {one ? (
          <PluginPage key={memberOf(one[0])} held={one} offers={more} onMarketplaces={() => setPane({ kind: "marketplaces" })} />
        ) : chosen?.kind === "found" ? (
          <FoundPlugin key={memberOf(chosen.offers[0])} offers={[...chosen.offers, ...more]} />
        ) : chosen?.kind === "marketplaces" ? (
          <MarketplacesPage places={listed.flatMap(({ where, list: its }) => (its ? [{ where, marketplaces: its.marketplaces, plugins: its.plugins }] : []))} />
        ) : list ? (
          <EmptyPane icon={Plug} title={t.emptyTitle} data-plugins-empty="">
            {t.empty}
          </EmptyPane>
        ) : (
          <div className="flex-1" />
        )}
        <McpServerLine />
        {places.map((where) => (
          <StaleAgents key={where.cli} cli={where.cli} />
        ))}
      </div>
    </div>
  );
}

/** The plugin one of `members` is: found again after a tool's copy came or went. */
const heldBy = (ones: readonly Held[][], members: readonly string[]) => ones.find((one) => one.some((held) => members.includes(memberOf(held))));

/** What a tool that has not got the plugin `like` offers of it, on its page: nothing while that is read. */
function useElsewhere(lacking: Listed | undefined, like: Held | Offered | undefined): Offered[] {
  const wanted = lacking !== undefined && like !== undefined && (lacking.list?.marketplaces.length ?? 0) > 0;
  const { found, query } = usePluginSearch(lacking?.where ?? NOWHERE, like?.plugin.name ?? "", null, wanted);
  if (!wanted || query !== like.plugin.name) return [];
  return joinOffered([lacking], () => found?.plugins ?? [], [])
    .flat()
    .filter((offer) => isSame(like, offer))
    .slice(0, 1);
}
const NOWHERE: Where = { cli: "claude", projectId: null };

/**
 * What the right side shows now: what was chosen while it is still there; the installed plugin's own page once one found
 * is installed; else the first plugin, one that is on here before one that is not. Null: nothing installed yet.
 */
function shownPane(pane: Pane, ones: readonly Held[][]): Pane {
  if (pane?.kind === "found") {
    const members = pane.offers.map(memberOf);
    const got = ones.find((one) => one.some((held) => members.includes(memberOf(held)) && held.plugin.group === "here"));
    return got ? { kind: "plugin", members: [...members, ...got.map(memberOf)] } : pane;
  }
  if (pane?.kind === "marketplaces" || (pane && heldBy(ones, pane.members))) return pane;
  const first = ones.find((one) => leadOf(one).plugin.group === "here" && leadOf(one).plugin.on) ?? ones.find((one) => leadOf(one).plugin.group !== "builtIn");
  return first ? { kind: "plugin", members: first.map(memberOf) } : null;
}

/** Still reading; past a few seconds, what takes it so long. */
function Reading({ cli }: { cli: string }) {
  const t = useMessages(pluginsMessages);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), LONG_READ_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <EmptyState place="list" grace>
      {long ? t.readingLong(cli) : t.reading}
    </EmptyState>
  );
}

/** "12 skills · 1 MCP server"; what a built-in one is for; nothing to list, its description. */
function bringsLine(plugin: InstalledPlugin, t: typeof pluginsMessages): string {
  const brought = plugin.brings.map((part) => t.count(part.kind, part.items.length)).join(" · ");
  return (plugin.group === "builtIn" ? plugin.description : brought) || plugin.description || t.noDescription;
}

/** After a change, the running agents it has not reached, and the restart of those that lose nothing by it. */
function StaleAgents({ cli }: { cli: PluginCli }) {
  const t = useMessages(pluginsMessages);
  const { all, idle } = useStaleAgents(cli);
  if (all.length === 0) return null;
  const atWork = all.length - idle.length;
  return (
    <div role="status" data-stale-agents className={cn(KIT_FOOT, "flex flex-wrap items-center gap-x-3 gap-y-1")}>
      <p className="min-w-0 flex-1 text-(length:--text-ui) leading-5 text-dp-text">
        <Figures text={t.stale(all.length)} />
        {atWork > 0 && (
          <span className="text-dp-text-2">
            {" · "}
            <Figures text={t.staleAtWork(atWork)} />
          </span>
        )}
        <span className="block text-xs text-dp-text-3">{t.restartHint}</span>
      </p>
      {idle.length > 0 && (
        <Button type="button" variant="outline" size="sm" data-restart-idle onClick={() => void restartIdle(idle)}>
          {t.restartIdle(idle.length)}
        </Button>
      )}
    </div>
  );
}
