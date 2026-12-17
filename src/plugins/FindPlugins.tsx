import { useEffect, useState } from "react";
import { ChevronLeft, Search, Store } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { EmptyPane } from "@/settings/parts";
import { searchPlugins, type AvailablePlugin, type Marketplace, type PluginSearch, type Where } from "./ipc";
import { pluginsMessages } from "./messages";
import { COLUMN, Fact, Facts, Head, InstallLine, PAGE, Problem, SourceText } from "./parts";
import { placeKey, usePlugins } from "./pluginsStore";

/** A pause in the typing before the marketplaces are searched. */
const TYPING_MS = 200;
const ALL = "*";

/** What the person was looking for, kept while a result is read: Results brings the same list back. */
export interface Finding {
  query: string;
  marketplace: string | null;
}

/**
 * What the marketplaces offer, searched in Rust (one of them alone lists over five thousand plugins): the most installed
 * first until something is typed. A result opens its page, where it is installed: nothing installs from the list.
 */
export function FindPlugins({
  where,
  marketplaces,
  finding,
  onFinding,
  onOpen,
  onMarketplaces,
}: {
  where: Where;
  marketplaces: Marketplace[];
  finding: Finding;
  onFinding: (next: Finding) => void;
  onOpen: (plugin: AvailablePlugin) => void;
  onMarketplaces: () => void;
}) {
  const t = useMessages(pluginsMessages);
  const changes = usePlugins((s) => s.changes);
  const [read, setRead] = useState<{ found: PluginSearch | null; error?: unknown; query: string }>({ found: null, query: "" });
  const [attempt, setAttempt] = useState(0);
  const { query, marketplace } = finding;
  const key = placeKey(where);

  useEffect(() => {
    if (marketplaces.length === 0) return;
    let live = true;
    const timer = setTimeout(
      () => {
        searchPlugins(where, query, marketplace).then(
          (found) => live && setRead({ found, query }),
          (error: unknown) => live && setRead({ found: null, error, query }),
        );
      },
      query ? TYPING_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` is what `where` holds; `changes`: a marketplace added or updated since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, query, marketplace, marketplaces.length, changes, attempt]);

  if (marketplaces.length === 0)
    return (
      <EmptyPane
        icon={Store}
        title={t.noMarketplaceTitle}
        actions={
          <Button type="button" size="sm" onClick={onMarketplaces}>
            {t.toMarketplaces}
          </Button>
        }
      >
        {t.noMarketplace}
      </EmptyPane>
    );

  const { found } = read;
  return (
    <section aria-label={t.findTitle} data-find-plugins className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Head title={t.findTitle} />
      <div className="flex shrink-0 flex-wrap gap-2 px-6 pt-2 pb-3">
        <div className="relative min-w-48 flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-dp-text-3" />
          <Input
            type="search"
            autoFocus
            data-plugin-search
            aria-label={t.search}
            placeholder={t.searchPlaceholder}
            value={query}
            onChange={(e) => onFinding({ ...finding, query: e.currentTarget.value })}
            className="pl-8"
          />
        </div>
        <Select value={marketplace ?? ALL} onValueChange={(next) => onFinding({ ...finding, marketplace: next === ALL ? null : next })}>
          <SelectTrigger aria-label={t.marketplace} data-find-marketplace className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.allMarketplaces}</SelectItem>
            {marketplaces.map((one) => (
              <SelectItem key={one.name} value={one.name}>
                {one.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {read.error !== undefined ? (
        <InlineProblem title={t.searchFailed} error={read.error} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      ) : !found ? (
        <EmptyState grace>{t.searching}</EmptyState>
      ) : found.plugins.length === 0 ? (
        <div className="px-6 py-6">
          <p className="text-(length:--text-ui) text-dp-text">{t.noMatch(read.query)}</p>
          <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{t.noMatchNext}</p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <p role="status" className="px-2 pb-1 text-xs text-dp-text-3">
            <Figures text={read.query.trim() ? t.matches(found.plugins.length, found.total) : t.shown(found.plugins.length, found.total.toLocaleString("en"))} />
          </p>
          <ul className="flex flex-col">
            {found.plugins.map((plugin) => (
              <li key={plugin.id}>
                <button
                  type="button"
                  data-found={plugin.id}
                  onClick={() => onOpen(plugin)}
                  className="flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-2 text-left outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
                >
                  <span className="flex w-full items-baseline gap-2">
                    <span className="min-w-0 truncate text-(length:--text-ui) leading-5 font-medium text-dp-text">{plugin.name}</span>
                    <span className="min-w-0 shrink truncate text-xs text-dp-text-3">{plugin.marketplace}</span>
                    {plugin.installs !== undefined && (
                      <span className="ml-auto shrink-0 text-xs text-dp-text-3">
                        <Figures text={t.installs(formatCount(plugin.installs))} />
                      </span>
                    )}
                  </span>
                  {plugin.description && <span className="line-clamp-2 max-w-2xl text-(length:--text-ui) leading-5 break-words text-dp-text-2">{plugin.description}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** One found, before it is installed: what it is and where it comes from, then Install. */
export function FoundPlugin({ where, plugin, onBack }: { where: Where; plugin: AvailablePlugin; onBack: () => void }) {
  const t = useMessages(pluginsMessages);
  return (
    <section aria-label={plugin.name} data-found-page={plugin.id} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex min-h-12 shrink-0 items-center gap-2 py-2 pr-4 pl-4">
        <Button type="button" variant="ghost" size="sm" data-find-back onClick={onBack} className="text-dp-text-2 hover:text-dp-text">
          <ChevronLeft data-icon="inline-start" />
          {t.back}
        </Button>
        <h4 title={plugin.name} className="min-w-0 truncate text-sm font-medium text-dp-text">
          {plugin.name}
        </h4>
        {plugin.installs !== undefined && (
          <span className="shrink-0 text-xs text-dp-text-3">
            <Figures text={t.installs(formatCount(plugin.installs))} />
          </span>
        )}
      </header>
      <div className={PAGE}>
        <div className={COLUMN}>
          {/* What is about to be trusted, named over the button that installs it. */}
          <div className="flex flex-col gap-4 rounded-lg border border-dp-line px-3 py-3">
            <Facts>
              <Fact label={t.marketplace}>{plugin.marketplace}</Fact>
              <Fact label={t.source}>
                <SourceText name={plugin.name} source={plugin.source} />
              </Fact>
              {plugin.command && (
                <Fact label={t.runs}>
                  <code className="font-mono text-xs break-all">{plugin.command}</code>
                </Fact>
              )}
              {plugin.version && (
                <Fact label={t.version}>
                  <span className="font-mono text-xs">{plugin.version}</span>
                </Fact>
              )}
            </Facts>
            <Problem where={where} subject={plugin.id} />
            <InstallLine where={where} id={plugin.id} name={plugin.name} />
          </div>
          <p className="text-(length:--text-ui) leading-5 text-pretty break-words text-dp-text">{plugin.description?.trim() || t.noDescription}</p>
        </div>
      </div>
    </section>
  );
}

/** "1.2M", "445k", "312". */
export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${n < 10_000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") : Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}
