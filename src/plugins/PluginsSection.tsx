import { useEffect, useState } from "react";
import { ChevronRight, Plug, Plus, Store } from "lucide-react";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelToggleItem } from "@/components/PanelTabs";
import { Button } from "@/components/ui/button";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { AppError } from "@/ipc/invoke";
import { cn } from "@/lib/utils";
import { DETAIL, EmptyPane, LIST_GROUP_LABEL, LIST_PAGE, ListRow, SectionActions, SIDE_LIST, SIDE_ROWS } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { FindPlugins, FoundPlugin, type Finding } from "./FindPlugins";
import { PLUGIN_CLIS, type AvailablePlugin, type InstalledPlugin, type PluginCli, type PluginsList, type Where } from "./ipc";
import { MarketplacesPage } from "./MarketplacesPage";
import { McpServerLine } from "./McpServerLine";
import { pluginsMessages } from "./messages";
import { PluginPage } from "./PluginPage";
import { restartIdle, useStaleAgents } from "./pluginRestart";
import { placeKey, usePlugins } from "./pluginsStore";

/*
 * Settings › Plugins (docs/design/plugins.md): the plugins down the left, those on here first, each with what it brings;
 * one page on the right, a plugin's, the search's or the marketplaces'. Every change is the CLI's own command, run on a
 * click made here. Plain on purpose: one list, one page, no tabs.
 */

/** What the right side shows. */
type Pane = { kind: "plugin"; id: string } | { kind: "find" } | { kind: "found"; plugin: AvailablePlugin } | { kind: "marketplaces" } | null;

/** When a list still being read says what takes it so long. */
const LONG_READ_MS = 4000;

export default function PluginsSection() {
  const t = useMessages(pluginsMessages);
  const agents = useAgents((s) => s.agents);
  const agentsLoaded = useAgents((s) => s.loaded);
  const loadAgents = useAgents((s) => s.load);
  const projectId = useProjects((s) => (s.view === "project" ? s.activeId : null));
  const picked = usePlugins((s) => s.cli);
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
  const cli = picked && clis.includes(picked) ? picked : clis[0];
  if (!agentsLoaded || !accountsLoaded) return <EmptyState grace>{t.reading}</EmptyState>;
  if (!cli)
    return (
      <EmptyPane icon={Plug} title={t.noCliTitle} data-plugins-no-cli="">
        {t.noCli(PLUGIN_CLIS.map((id) => AGENTS[id].label).join(", "))}
      </EmptyPane>
    );
  const account = cli === "claude" ? profiles.find((profile) => profile.id === active) : undefined;
  const where: Where = { cli, projectId, ...(account ? { configDir: account.configDir } : {}) };
  return <CliPlugins key={placeKey(where)} where={where} clis={clis} account={account?.name} />;
}

function CliPlugins({ where, clis, account }: { where: Where; clis: PluginCli[]; account?: string }) {
  const t = useMessages(pluginsMessages);
  const entry = usePlugins((s) => s.byPlace[placeKey(where)]);
  const load = usePlugins((s) => s.load);
  const [pane, setPane] = useState<Pane>(null);
  const [finding, setFinding] = useState<Finding>({ query: "", marketplace: null });
  const cli = AGENTS[where.cli].label;

  useEffect(() => {
    void load(where);
    // `where` is this component's key: it never changes under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const list = entry?.list;
  const asked = usePlugins((s) => s.asked);
  useEffect(() => {
    if (!asked || !list || where.cli !== "claude") return;
    if (list.plugins.some((plugin) => plugin.id === asked.id)) setPane({ kind: "plugin", id: asked.id });
    else {
      setFinding({ query: asked.name, marketplace: null });
      setPane({ kind: "find" });
    }
    usePlugins.setState({ asked: null });
  }, [asked, list, where.cli]);
  const picker = <CliPicker clis={clis} cli={where.cli} account={account} />;
  if (!list) {
    return (
      <div className={LIST_PAGE}>
        {/* The other CLI stays in reach while this one is read, or cannot be. */}
        {clis.length > 1 && <div className={SIDE_LIST}>{picker}</div>}
        <div className={DETAIL}>
          {entry?.status === "error" ? (
            entry.error instanceof AppError && entry.error.kind === "toolsUnavailable" ? (
              <InlineProblem title={t.tooOld(cli)} next={t.tooOldNext} error={entry.error} action={{ label: t.retry, onClick: () => void load(where) }} />
            ) : (
              <InlineProblem title={t.listFailed} next={t.listNext(cli)} error={entry.error} action={{ label: t.retry, onClick: () => void load(where) }} />
            )
          ) : (
            <Reading cli={cli} />
          )}
        </div>
      </div>
    );
  }

  const chosen = shownPane(pane, list);
  return (
    <div className={LIST_PAGE}>
      <SectionActions>
        <Button type="button" variant="outline" size="sm" data-add-plugin onClick={() => setPane({ kind: "find" })}>
          <Plus data-icon="inline-start" />
          {t.add}
        </Button>
      </SectionActions>
      <div className={SIDE_LIST}>
        {picker}
        <PluginRows list={list} inProject={where.projectId !== null} chosen={chosen?.kind === "plugin" ? chosen.id : null} onChoose={(id) => setPane({ kind: "plugin", id })} />
        <div className="shrink-0 border-t border-dp-line py-2">
          <ListRow
            chosen={chosen?.kind === "marketplaces"}
            aria-current={chosen?.kind === "marketplaces" ? "true" : undefined}
            icon={Store}
            name={t.marketplaces}
            nameAside={<span className="font-mono text-xs text-dp-text-3 tabular-nums">{list.marketplaces.length}</span>}
            data-marketplaces-row=""
            onClick={() => setPane({ kind: "marketplaces" })}
          />
        </div>
      </div>
      <div className={DETAIL}>
        {chosen?.kind === "plugin" ? (
          <PluginPage
            key={chosen.id}
            where={where}
            plugin={list.plugins.find((plugin) => plugin.id === chosen.id)!}
            marketplace={list.marketplaces.find((m) => m.name === chosen.id.split("@")[1])}
            onMarketplaces={() => setPane({ kind: "marketplaces" })}
          />
        ) : chosen?.kind === "found" ? (
          <FoundPlugin key={chosen.plugin.id} where={where} plugin={chosen.plugin} onBack={() => setPane({ kind: "find" })} />
        ) : chosen?.kind === "find" ? (
          <FindPlugins where={where} marketplaces={list.marketplaces} finding={finding} onFinding={setFinding} onOpen={(plugin) => setPane({ kind: "found", plugin })} onMarketplaces={() => setPane({ kind: "marketplaces" })} />
        ) : chosen?.kind === "marketplaces" ? (
          <MarketplacesPage where={where} marketplaces={list.marketplaces} plugins={list.plugins} />
        ) : (
          <EmptyPane
            icon={Plug}
            title={t.emptyTitle}
            data-plugins-empty=""
            actions={
              <Button type="button" size="sm" onClick={() => setPane({ kind: "find" })}>
                <Plus data-icon="inline-start" />
                {t.add}
              </Button>
            }
          >
            {t.empty}
          </EmptyPane>
        )}
        <McpServerLine />
        <StaleAgents cli={where.cli} />
      </div>
    </div>
  );
}

/**
 * What the right side shows now: what was chosen while it is still there; the installed plugin's own page once one found
 * is installed; else the first plugin, one that is on here before one that is not. Null: nothing installed yet.
 */
function shownPane(pane: Pane, list: PluginsList): Pane {
  if (pane?.kind === "found" && list.plugins.some((plugin) => plugin.id === pane.plugin.id && plugin.group === "here")) return { kind: "plugin", id: pane.plugin.id };
  if (pane && pane.kind !== "plugin") return pane;
  if (pane && list.plugins.some((plugin) => plugin.id === pane.id)) return pane;
  const first = list.plugins.find((plugin) => plugin.group === "here" && plugin.on) ?? list.plugins.find((plugin) => plugin.group !== "builtIn");
  return first ? { kind: "plugin", id: first.id } : null;
}

/** Still reading; past a few seconds, what takes it so long. */
function Reading({ cli }: { cli: string }) {
  const t = useMessages(pluginsMessages);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), LONG_READ_MS);
    return () => clearTimeout(timer);
  }, []);
  return <EmptyState grace>{long ? t.readingLong(cli) : t.reading}</EmptyState>;
}

/** Whose plugins, when more than one CLI here has some, and on which account when there are several. */
function CliPicker({ clis, cli, account }: { clis: PluginCli[]; cli: PluginCli; account?: string }) {
  const t = useMessages(pluginsMessages);
  if (clis.length < 2 && !account) return null;
  return (
    <div className="flex shrink-0 flex-col gap-1 px-2 pb-3">
      {clis.length > 1 && (
        <ToggleGroup type="single" aria-label={t.cliPicker} value={cli} onValueChange={(next) => next && usePlugins.setState({ cli: next as PluginCli })} className="w-full">
          {clis.map((id) => (
            <PanelToggleItem key={id} value={id} data-plugins-cli={id} className="flex-1">
              {AGENTS[id].label}
            </PanelToggleItem>
          ))}
        </ToggleGroup>
      )}
      {account && <p className="truncate text-xs text-dp-text-3">{t.account(account)}</p>}
    </div>
  );
}

type Group = "on" | "off" | "elsewhere" | "builtIn";

function PluginRows({ list, inProject, chosen, onChoose }: { list: PluginsList; inProject: boolean; chosen: string | null; onChoose: (id: string) => void }) {
  const t = useMessages(pluginsMessages);
  const [builtInOpen, setBuiltInOpen] = useState(false);
  const of = (group: Group) =>
    list.plugins.filter((plugin) => (group === "elsewhere" || group === "builtIn" ? plugin.group === group : plugin.group === "here" && plugin.on === (group === "on")));
  const builtIn = of("builtIn");
  const label = { on: inProject ? t.groups.on : t.groups.onEverywhere, off: inProject ? t.groups.off : t.groups.offEverywhere, elsewhere: t.groups.elsewhere, builtIn: t.groups.builtIn };
  const rows = (plugins: InstalledPlugin[]) => (
    <ul>
      {plugins.map((plugin) => (
        <li key={plugin.id}>
          <ListRow chosen={chosen === plugin.id} aria-current={chosen === plugin.id ? "true" : undefined} name={plugin.name} summary={bringsLine(plugin, t)} data-plugin-row={plugin.id} onClick={() => onChoose(plugin.id)} />
        </li>
      ))}
    </ul>
  );
  return (
    <nav aria-label={t.listLabel} className={SIDE_ROWS}>
      {(["on", "off", "elsewhere"] as const).map((group) => {
        const plugins = of(group);
        if (plugins.length === 0) return null;
        return (
          <section key={group} data-plugin-group={group} aria-labelledby={`plugins-${group}`} className="not-first:pt-3">
            <h5 id={`plugins-${group}`} className={LIST_GROUP_LABEL}>
              {label[group]} <Count n={plugins.length} />
            </h5>
            {rows(plugins)}
          </section>
        );
      })}
      {builtIn.length > 0 && (
        <section data-plugin-group="builtIn" className="not-first:pt-3">
          {/* Folded: they come with the CLI, and nobody looks for them here first. */}
          <button
            type="button"
            aria-expanded={builtInOpen}
            onClick={() => setBuiltInOpen((open) => !open)}
            className="dp-label flex h-7 w-full items-center gap-1 rounded-md px-2 text-left outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
          >
            {label.builtIn} <Count n={builtIn.length} />
            <ChevronRight aria-hidden className={cn("ml-auto size-3.5", builtInOpen && "rotate-90")} />
          </button>
          {builtInOpen && rows(builtIn)}
        </section>
      )}
    </nav>
  );
}

const Count = ({ n }: { n: number }) => <span className="ml-1 font-mono font-normal text-dp-text-3 tabular-nums">{n}</span>;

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
    <div role="status" data-stale-agents className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-dp-line py-3">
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
