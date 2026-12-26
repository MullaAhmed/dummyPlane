import { useEffect, useState } from "react";
import { Plug, Plus, Store } from "lucide-react";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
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
import { PLUGIN_CLIS, type AvailablePlugin, type InstalledPlugin, type PluginCli, type PluginsList, type Where } from "./ipc";
import { MarketplacesPage } from "./MarketplacesPage";
import { McpServerLine } from "./McpServerLine";
import { pluginsMessages } from "./messages";
import { PluginPage } from "./PluginPage";
import { restartIdle, useStaleAgents } from "./pluginRestart";
import { placeKey, usePlugins, type PluginsEntry } from "./pluginsStore";
import { formatCount, usePluginSearch, type PluginFind } from "./usePluginSearch";

/*
 * The Library's "Plugins" (docs/design/plugins.md), laid out as its other lists: what is installed and what the
 * marketplaces offer, in one list; at the right the page of the chosen one, where it is switched, updated, removed or
 * installed. No choice of a tool first: Claude's come first, another tool's own in a group at the end, each row knowing
 * whose it is. Every change is the tool's own command, run on a click made here.
 */

/** What the right side shows. */
type Pane = { kind: "plugin"; cli: PluginCli; id: string } | { kind: "found"; cli: PluginCli; plugin: AvailablePlugin } | { kind: "marketplaces" } | null;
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
      setPane({ kind: "plugin", cli: "claude", id: asked.id });
    } else {
      search.setQuery(asked.name);
      search.setScope("available");
    }
    usePlugins.setState({ asked: null });
    // Once per plugin asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, list, first.cli]);

  const listOf = (cli: PluginCli) => (cli === first.cli ? list : otherList);
  const whereOf = (cli: PluginCli) => places.find((where) => where.cli === cli)!;
  const chosen = shownPane(pane, first.cli, list, listOf);
  const inProject = first.projectId !== null;
  const installed = (of: PluginsList | undefined) => (scope === "available" ? [] : (of?.plugins ?? []).filter((plugin) => matches(plugin.name, plugin.description)));
  const mine = installed(list);
  const groups = [
    { id: "on", label: inProject ? t.groups.on : t.groups.onEverywhere, items: mine.filter((p) => p.group === "here" && p.on) },
    { id: "off", label: inProject ? t.groups.off : t.groups.offEverywhere, items: mine.filter((p) => p.group === "here" && !p.on) },
    { id: "elsewhere", label: t.groups.elsewhere, items: mine.filter((p) => p.group === "elsewhere") },
    { id: "builtIn", label: t.groups.builtIn, items: mine.filter((p) => p.group === "builtIn") },
  ];
  const theirs = installed(otherList);
  /** What is not installed here yet: what is has its own row over it. */
  const toAdd = (find: PluginFind, of: PluginsList | undefined) => (offers && has(of) ? (find.found?.plugins ?? []).filter((plugin) => !of!.plugins.some((p) => p.id === plugin.id && p.group === "here")) : []);
  const offered = toAdd(found, list);
  const offeredThere = second ? toAdd(foundThere, otherList) : [];
  const reads = (find: PluginFind, of: PluginsList | undefined) => offers && has(of) && !find.found && find.error === undefined;
  const searching = reads(found, list) || (second !== undefined && reads(foundThere, otherList));
  const nothing = list !== undefined && !searching && mine.length + theirs.length + offered.length + offeredThere.length === 0;
  const marketplaces = [...new Set([...(list?.marketplaces ?? []), ...(otherList?.marketplaces ?? [])].map((m) => m.name))];
  const noMarketplace = list !== undefined && marketplaces.length === 0;

  const installedRow = (cli: PluginCli) => (plugin: InstalledPlugin) => {
    const is = chosen?.kind === "plugin" && chosen.cli === cli && chosen.id === plugin.id;
    return (
      <li key={plugin.id}>
        <ListRow chosen={is} aria-current={is ? "true" : undefined} name={plugin.name} summary={bringsLine(plugin, t)} data-plugin-row={plugin.id} onClick={() => setPane({ kind: "plugin", cli, id: plugin.id })} />
      </li>
    );
  };
  const foundRow = (cli: PluginCli) => (plugin: AvailablePlugin) => {
    const is = chosen?.kind === "found" && chosen.cli === cli && chosen.plugin.id === plugin.id;
    return (
      <li key={plugin.id}>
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
          onClick={() => setPane({ kind: "found", cli, plugin })}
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
  const plugin = chosen?.kind === "plugin" ? listOf(chosen.cli)?.plugins.find((p) => p.id === chosen.id) : undefined;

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
          <KitGroup key={group.id} id={group.id} label={group.label} items={group.items} row={installedRow(first.cli)} />
        ))}
        {second && <KitGroup id={`in-${second.cli}`} label={t.inTool(AGENTS[second.cli].label)} items={theirs} row={installedRow(second.cli)} />}
        {problemOf(second, other)}
        <KitGroup id="available" label={l.available} items={offered} row={foundRow(first.cli)} />
        {offered.length > 0 && found.found && (
          <p role="status" className="px-2 py-1 text-xs text-dp-text-3">
            <Figures text={found.query ? t.matches(found.found.plugins.length, found.found.total) : t.shown(found.found.plugins.length, found.found.total.toLocaleString("en"))} />
          </p>
        )}
        {second && <KitGroup id={`available-${second.cli}`} label={t.availableIn(AGENTS[second.cli].label)} items={offeredThere} row={foundRow(second.cli)} />}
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
        {chosen?.kind === "plugin" && plugin ? (
          <PluginPage
            key={`${chosen.cli}:${chosen.id}`}
            where={whereOf(chosen.cli)}
            plugin={plugin}
            marketplace={listOf(chosen.cli)!.marketplaces.find((m) => m.name === chosen.id.split("@")[1])}
            onMarketplaces={() => setPane({ kind: "marketplaces" })}
          />
        ) : chosen?.kind === "found" ? (
          <FoundPlugin key={`${chosen.cli}:${chosen.plugin.id}`} where={whereOf(chosen.cli)} plugin={chosen.plugin} />
        ) : chosen?.kind === "marketplaces" ? (
          <MarketplacesPage places={places.flatMap((where) => (listOf(where.cli) ? [{ where, marketplaces: listOf(where.cli)!.marketplaces, plugins: listOf(where.cli)!.plugins }] : []))} />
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

/**
 * What the right side shows now: what was chosen while it is still there; the installed plugin's own page once one found
 * is installed; else the first plugin, one that is on here before one that is not. Null: nothing installed yet.
 */
function shownPane(pane: Pane, lead: PluginCli, list: PluginsList | undefined, listOf: (cli: PluginCli) => PluginsList | undefined): Pane {
  if (pane?.kind === "found" && listOf(pane.cli)?.plugins.some((plugin) => plugin.id === pane.plugin.id && plugin.group === "here")) return { kind: "plugin", cli: pane.cli, id: pane.plugin.id };
  if (pane && pane.kind !== "plugin") return pane;
  if (pane && listOf(pane.cli)?.plugins.some((plugin) => plugin.id === pane.id)) return pane;
  const first = list?.plugins.find((plugin) => plugin.group === "here" && plugin.on) ?? list?.plugins.find((plugin) => plugin.group !== "builtIn");
  return first ? { kind: "plugin", cli: lead, id: first.id } : null;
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
