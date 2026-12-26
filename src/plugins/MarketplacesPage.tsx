import { useState } from "react";
import { RefreshCw, Store, Trash2 } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { confirmAction } from "@/components/confirm";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { KIT_DETAIL } from "@/libraryPage/kitParts";
import { SETTING_HINT } from "@/settings/parts";
import { Hint } from "@/shell/buttons";
import { cn } from "@/lib/utils";
import type { InstalledPlugin, Marketplace, Where } from "./ipc";
import { pluginsMessages } from "./messages";
import { CARD, COLUMN, Head, PAGE, Part, Problem, SourceText, Spinner } from "./parts";
import { ADD_MARKETPLACE, usePlugins } from "./pluginsStore";

/**
 * The marketplaces plugins come from: one is added by its address, typed by the person; each is updated or removed. A
 * removal takes its plugins with it, so it says which first.
 */
export function MarketplacesPage({ places }: { places: readonly { where: Where; marketplaces: Marketplace[]; plugins: InstalledPlugin[] }[] }) {
  const t = useMessages(pluginsMessages);
  return (
    <section aria-label={t.marketplaces} data-marketplaces className={KIT_DETAIL}>
      <div className={PAGE}>
        <div className={COLUMN}>
          <Head icon={Store} title={t.marketplaces} line={t.marketplacesHint} />
          {places.map((place) => (
            // Several tools: each under its name, as each keeps its own.
            <Part key={place.where.cli} data-marketplaces-of={place.where.cli} label={places.length > 1 ? AGENTS[place.where.cli].label : t.sourceLabel}>
              <Marketplaces {...place} />
            </Part>
          ))}
        </div>
      </div>
    </section>
  );
}

function Marketplaces({ where, marketplaces, plugins }: { where: Where; marketplaces: Marketplace[]; plugins: InstalledPlugin[] }) {
  const t = useMessages(pluginsMessages);
  const busy = usePlugins((s) => s.busy[where.cli]);
  const run = usePlugins((s) => s.run);
  const [source, setSource] = useState("");
  const adding = busy?.do === "addMarketplace";

  const add = async () => {
    const typed = source.trim();
    if (!typed || busy) return;
    const result = await run(where, { do: "addMarketplace", source: typed });
    if (result?.status === "done") setSource("");
  };

  const remove = async (marketplace: Marketplace) => {
    const its = plugins.filter((plugin) => plugin.marketplace === marketplace.name);
    const yes = await confirmAction({
      title: t.removeMarketplaceTitle(marketplace.name),
      description: its.length === 0 ? t.removeMarketplaceAlone : t.removeMarketplaceWith(its.map((plugin) => plugin.name).join(", "), its.length),
      confirm: t.remove,
      cancel: t.cancel,
      destructive: true,
    });
    if (yes) void run(where, { do: "removeMarketplace", name: marketplace.name });
  };

  return (
        <div className="flex flex-col gap-4">
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void add();
            }}
          >
            <div className="flex gap-2">
              <Input
                data-marketplace-source
                value={source}
                spellCheck={false}
                autoComplete="off"
                placeholder={t.sourcePlaceholder}
                aria-label={t.sourceLabel}
                onChange={(e) => setSource(e.currentTarget.value)}
                className="min-w-0 flex-1"
              />
              <Button type="submit" variant="outline" data-marketplace-add disabled={busy !== undefined || !source.trim()} aria-busy={adding || undefined}>
                {adding && <Spinner />}
                {adding ? t.adding : t.addSource}
              </Button>
            </div>
            <Problem where={where} subject={ADD_MARKETPLACE} />
          </form>
          {marketplaces.length === 0 ? (
            <p className={cn(SETTING_HINT, "text-dp-text-3")}>{t.noMarketplacesYet}</p>
          ) : (
            <ul className={cn(CARD, "border-y border-dp-line")}>
              {marketplaces.map((marketplace) => {
                const installed = plugins.filter((plugin) => plugin.marketplace === marketplace.name).length;
                const mine = busy && (busy.do === "updateMarketplace" || busy.do === "removeMarketplace") && busy.name === marketplace.name ? busy.do : undefined;
                return (
                  <li key={marketplace.name} data-marketplace={marketplace.name} className="flex flex-col gap-2 py-2.5">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p title={marketplace.name} className="truncate text-(length:--text-ui) leading-5 text-dp-text">
                          {marketplace.name}
                        </p>
                        <p className="truncate leading-4">
                          {marketplace.source ? (
                            <SourceText quiet name={marketplace.name} source={marketplace.source} url={marketplace.url} />
                          ) : (
                            <span className="text-xs text-dp-text-3">{t.builtInMarketplace(AGENTS[where.cli].label)}</span>
                          )}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-dp-text-3">
                        <Figures text={t.fromIt(installed)} />
                      </span>
                      {marketplace.own && (
                        <span className="flex shrink-0 items-center">
                          <Hint label={t.updateMarketplace(marketplace.name)}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              data-marketplace-update
                              aria-label={t.updateMarketplace(marketplace.name)}
                              aria-busy={mine === "updateMarketplace" || undefined}
                              disabled={busy !== undefined}
                              onClick={() => void run(where, { do: "updateMarketplace", name: marketplace.name })}
                              className="text-dp-text-2 hover:text-dp-text"
                            >
                              <RefreshCw className={mine === "updateMarketplace" ? "motion-safe:animate-spin" : undefined} />
                            </Button>
                          </Hint>
                          <Hint label={t.removeMarketplace(marketplace.name)}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              data-marketplace-remove
                              aria-label={t.removeMarketplace(marketplace.name)}
                              aria-busy={mine === "removeMarketplace" || undefined}
                              disabled={busy !== undefined}
                              onClick={() => void remove(marketplace)}
                              className="text-dp-text-2 hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger"
                            >
                              <Trash2 />
                            </Button>
                          </Hint>
                        </span>
                      )}
                    </div>
                    <Problem where={where} subject={marketplace.name} />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
  );
}
