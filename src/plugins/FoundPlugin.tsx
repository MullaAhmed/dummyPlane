import { AGENTS } from "@/agents/catalog";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { KIT_DETAIL } from "@/libraryPage/kitParts";
import { pluginsMessages } from "./messages";
import { memberOf, type Offered } from "./onePlugin";
import { COLUMN, Fact, Facts, Head, InstallLine, PAGE, Part, Problem, SourceText } from "./parts";
import { formatCount } from "./usePluginSearch";

/** One a marketplace offers, before it is installed: what it is, then where it comes from over the button that installs it. */
export function FoundPlugin({ offers }: { offers: readonly Offered[] }) {
  const t = useMessages(pluginsMessages);
  const { plugin } = offers[0];
  // The files each tool would get: said once when they are the same, else tool by tool. Nothing unseen is installed.
  const alike = offers.every((offer) => offer.plugin.source === plugin.source && offer.plugin.command === plugin.command && offer.plugin.version === plugin.version && offer.plugin.marketplace === plugin.marketplace);
  return (
    <section aria-label={plugin.name} data-found-page={plugin.id} className={KIT_DETAIL}>
      <div className={PAGE}>
        <div className={COLUMN}>
          <Head
            title={plugin.name}
            line={plugin.description?.trim() || t.noDescription}
            aside={
              plugin.installs !== undefined && (
                <span className="shrink-0 text-xs text-dp-text-3">
                  <Figures text={t.installs(formatCount(plugin.installs))} />
                </span>
              )
            }
          />
          {/* What is about to be trusted, named over the button that installs it. */}
          {(alike ? offers.slice(0, 1) : offers).map((offer) => (
            <Part key={memberOf(offer)} data-found-from={offer.where.cli} label={alike ? t.from : t.inTool(t.from, AGENTS[offer.where.cli].label)}>
              <Facts>
                <Fact label={t.marketplace}>{offer.plugin.marketplace}</Fact>
                <Fact label={t.source}>
                  <SourceText name={offer.plugin.name} source={offer.plugin.source} />
                </Fact>
                {offer.plugin.command && (
                  <Fact label={t.runs}>
                    <code className="font-mono text-xs break-all">{offer.plugin.command}</code>
                  </Fact>
                )}
                {offer.plugin.version && (
                  <Fact label={t.version}>
                    <span className="font-mono text-xs">{offer.plugin.version}</span>
                  </Fact>
                )}
              </Facts>
            </Part>
          ))}
          <Part label={t.install}>
            {offers.map((offer) => (
              <Problem key={memberOf(offer)} where={offer.where} subject={offer.plugin.id} several={offers.length > 1} />
            ))}
            <InstallLine targets={offers.map(({ where, plugin: its }) => ({ where, id: its.id }))} name={plugin.name} />
          </Part>
        </div>
      </div>
    </section>
  );
}
