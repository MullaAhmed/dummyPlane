import { fullAutoMessages } from "@/agents/fullAutoMessages";
import { askToTurnOn, turnOff, useFullAuto } from "@/agents/fullAutoStore";
import { focusNode } from "@/canvas/focusNode";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { MoreAbout } from "../MoreAbout";
import { SettingRow, SettingsGroup, ToggleRow } from "../parts";

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * Settings > Agents > Auto mode: Full auto's switch, and what it let through. Turning it on asks Rust, which asks
 * the person in a native dialog: the switch shows their answer, never the click alone. Until Rust has
 * said whether it is on there is no switch, which would read as off: the row says so, with a way to turn it off.
 */
export function FullAutoGroup() {
  const t = useMessages(fullAutoMessages);
  const known = useFullAuto((state) => state.known);
  const unread = useFullAuto((state) => state.unread);
  const on = useFullAuto((state) => state.on);
  const since = useFullAuto((state) => state.since);
  const passed = useFullAuto((state) => state.passed);
  const newest = [...passed].reverse();
  return (
    <SettingsGroup label={t.group}>
      {known ? (
        <ToggleRow data-setting="full-auto" label={t.label} hint={<MoreAbout line={t.front} more={t.more} paragraphs={t.rules} />} checked={on} onCheckedChange={(next) => void (next ? askToTurnOn() : turnOff())} />
      ) : (
        <SettingRow
          data-setting="full-auto"
          label={t.label}
          labels={false}
          hint={unread ? t.unread.hint : t.front}
          control={({ describedBy }) =>
            unread ? (
              <span className="flex items-center gap-3">
                <span className="text-(length:--text-ui) text-dp-wait">{t.unread.row}</span>
                <Button type="button" size="sm" variant="outline" aria-label={t.turnOff} aria-describedby={describedBy} onClick={() => void turnOff()}>
                  {t.unread.off}
                </Button>
              </span>
            ) : (
              <span className="text-(length:--text-ui) text-dp-text-2">{t.unread.asking}</span>
            )
          }
        />
      )}
      {newest.length > 0 && (
        <div data-full-auto-passed="" className="py-3">
          <div className="pb-1 text-(length:--text-ui) font-medium text-dp-text-2">{on && since !== null ? t.since(clock(since)) : t.whileOn}</div>
          <ul className="flex max-h-60 flex-col overflow-y-auto">
            {newest.map((one, index) => {
              const node = nodesStore.getState().nodes[one.node];
              const name = (node && nodeNameOf(node)) || one.node;
              return (
                <li key={`${one.at}-${index}`} className="flex min-h-8 items-center gap-3 text-(length:--text-ui)">
                  <span className="shrink-0 font-mono tabular-nums text-dp-text-2">{clock(one.at)}</span>
                  <span className="max-w-32 shrink-0 truncate font-medium text-dp-text">{name}</span>
                  <span className="min-w-0 flex-1 truncate text-dp-text-2" title={one.what}>
                    {one.what}
                  </span>
                  {node && (
                    <button type="button" className="shrink-0 text-dp-accent hover:underline" onClick={() => focusNode(one.node)}>
                      {t.show}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="pt-1 text-(length:--text-ui) text-dp-text-2">{t.linesGone}</p>
        </div>
      )}
    </SettingsGroup>
  );
}
