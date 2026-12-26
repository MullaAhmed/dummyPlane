import { AGENTS } from "@/agents/catalog";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { KitFold } from "@/libraryPage/kitParts";
import { SETTING_HINT } from "@/settings/parts";
import type { Where } from "./ipc";
import { pluginsMessages } from "./messages";
import { memberOf, type Held, type Offered } from "./onePlugin";
import { Spinner } from "./parts";
import { usePlugins } from "./pluginsStore";
import { useRunPlugin } from "./useRunPlugin";

/** Where a tool with no command to switch a plugin keeps it. */
export const SETTINGS_FILE: Record<Where["cli"], string> = { claude: "~/.claude/settings.json", codex: "~/.codex/config.toml" };

/**
 * "Advanced", folded at the foot of a plugin's page: which tools have it, in which version and state, and what is done to
 * one of them alone. `offers`: the tools that do not have it and could.
 */
export function PerTool({ held, offers, onRemove }: { held: readonly Held[]; offers: readonly Offered[]; onRemove: (held: Held) => void }) {
  const t = useMessages(pluginsMessages);
  if (held.length + offers.length < 2) return null;
  return (
    <KitFold label={t.advanced} data-per-tool="">
      <ul className="flex flex-col divide-y divide-dp-line">
        {held.map((one) => (
          <HeldRow key={memberOf(one)} held={one} onRemove={() => onRemove(one)} alone={held.length === 1} />
        ))}
        {offers.map((offer) => (
          <OfferRow key={memberOf(offer)} offer={offer} />
        ))}
      </ul>
    </KitFold>
  );
}

const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0";
const NAME = "text-(length:--text-ui) leading-5 text-dp-text";

function HeldRow({ held: { where, plugin }, onRemove, alone }: { held: Held; onRemove: () => void; /** The only tool that has it: the head's Remove is its. */ alone: boolean }) {
  const t = useMessages(pluginsMessages);
  const busy = usePlugins((s) => s.busy[where.cli]);
  const cli = AGENTS[where.cli].label;
  const goes = busy?.do === "remove" && busy.id === plugin.id;
  const state = plugin.group === "elsewhere" ? t.groups.elsewhere : t.stateOnly(plugin.on);
  const fixed = plugin.group === "here" && !plugin.can.switchHere && !plugin.can.switchEverywhere;
  return (
    <li data-tool={where.cli} className={ROW}>
      <span className="flex min-w-0 flex-1 basis-60 flex-col">
        <span className={NAME}>{cli}</span>
        <span className={SETTING_HINT}>{[state, plugin.version, plugin.marketplace].filter(Boolean).join(" · ")}</span>
        {fixed && <span className={SETTING_HINT}>{t.stateOnlyHint(cli, SETTINGS_FILE[where.cli])}</span>}
      </span>
      {!alone && plugin.can.remove && (
        <Button type="button" variant="ghost" size="sm" data-tool-remove={where.cli} disabled={busy !== undefined} aria-busy={goes || undefined} onClick={onRemove} className="text-dp-text-2 hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
          {goes && <Spinner />}
          {goes ? t.removing : t.removeFrom(cli)}
        </Button>
      )}
    </li>
  );
}

/** A tool without it: where it would come from, named over the button that installs it there. */
function OfferRow({ offer: { where, plugin } }: { offer: Offered }) {
  const t = useMessages(pluginsMessages);
  const busy = usePlugins((s) => s.busy[where.cli]);
  const run = useRunPlugin();
  const cli = AGENTS[where.cli].label;
  const mine = busy?.do === "install" && busy.id === plugin.id;
  return (
    <li data-tool={where.cli} data-tool-offer="" className={ROW}>
      <span className="flex min-w-0 flex-1 basis-60 flex-col">
        <span className={NAME}>{cli}</span>
        <span className={SETTING_HINT}>{[t.notInstalled, plugin.version, plugin.marketplace].filter(Boolean).join(" · ")}</span>
        <span className="font-mono text-xs break-all text-dp-text-3">{plugin.source}</span>
        <span className={SETTING_HINT}>{t.runsCode}</span>
      </span>
      <Button type="button" variant="outline" size="sm" data-tool-install={where.cli} disabled={busy !== undefined} aria-busy={mine || undefined} onClick={() => void run(where, { do: "install", id: plugin.id, place: "everywhere" })}>
        {mine && <Spinner />}
        {mine ? t.installing : t.installIn(cli)}
      </Button>
    </li>
  );
}
