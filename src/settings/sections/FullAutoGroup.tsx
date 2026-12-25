import { fullAutoMessages } from "@/agents/fullAutoMessages";
import { askToTurnOn, turnOff, useFullAuto } from "@/agents/fullAutoStore";
import { focusNode } from "@/canvas/focusNode";
import { useMessages } from "@/i18n";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { MoreAbout } from "../MoreAbout";
import { SettingsGroup, ToggleRow } from "../parts";

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * Settings > Agents > Auto mode: Full auto's checkbox, and what it let through. Checking it asks Rust, which asks the
 * person in a native dialog: the box shows their answer, never the click alone.
 */
export function FullAutoGroup() {
  const t = useMessages(fullAutoMessages);
  const on = useFullAuto((state) => state.on);
  const since = useFullAuto((state) => state.since);
  const passed = useFullAuto((state) => state.passed);
  const newest = [...passed].reverse();
  return (
    <SettingsGroup label={t.group}>
      <ToggleRow data-setting="full-auto" label={t.label} hint={<MoreAbout line={t.front} more={t.more} paragraphs={t.rules} />} checked={on} onCheckedChange={(next) => void (next ? askToTurnOn() : turnOff())} />
      {newest.length > 0 && (
        <div data-full-auto-passed="" className="px-3 py-2">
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
