import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { KIT_DETAIL } from "@/libraryPage/kitParts";
import type { AvailablePlugin, Where } from "./ipc";
import { pluginsMessages } from "./messages";
import { COLUMN, Fact, Facts, Head, InstallLine, PAGE, Part, Problem, SourceText } from "./parts";
import { formatCount } from "./usePluginSearch";

/** One a marketplace offers, before it is installed: what it is, then where it comes from over the button that installs it. */
export function FoundPlugin({ where, plugin }: { where: Where; plugin: AvailablePlugin }) {
  const t = useMessages(pluginsMessages);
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
          <Part label={t.from}>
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
          </Part>
          <Part label={t.install}>
            <Problem where={where} subject={plugin.id} />
            <InstallLine where={where} id={plugin.id} name={plugin.name} />
          </Part>
        </div>
      </div>
    </section>
  );
}
