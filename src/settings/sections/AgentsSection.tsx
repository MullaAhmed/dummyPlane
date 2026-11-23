import { AGENTS } from "@/agents/catalog";
import { setModelRouterOn, useModelRouter } from "@/app/modelRouterSetting";
import { MAX_SPAWNED_CHOICES, setMaxSpawned, setStopFinished, setSubagentTerminalsSetting, useSubagentSettings } from "@/app/subagentSettings";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { chooseFleetAgent, fleetAgent, useFleetAgent } from "@/fleet/fleetAgent";
import { fleetMessages } from "@/fleet/messages";
import { useMessages } from "@/i18n";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { ModelLevels } from "../ModelLevels";
import { SettingRow, SettingsGroup, ToggleRow } from "../parts";

/** Agents: the CLI the Fleet runs on, how sub-agents run, and the model router with its models by level. */
export function AgentsSection() {
  const t = useMessages(shellMessages).settings;
  const s = useMessages(settingsMessages);
  const fleetT = useMessages(fleetMessages).agent;
  // The CLI the Fleet runs on: the choice, Claude until one can carry it.
  const fleetCli = useFleetAgent(() => fleetAgent());
  const subagentTerminals = useSubagentSettings((state) => state.terminals);
  const maxSpawned = useSubagentSettings((state) => state.maxSpawned);
  const stopFinished = useSubagentSettings((state) => state.stopFinished);
  const modelRouter = useModelRouter((state) => state.on);
  return (
    <>
      <SettingsGroup label={s.groups.fleet}>
        <SettingRow
          data-fleet-agent=""
          label={s.fleetAgent}
          hint={s.hints.fleetAgent}
          labels={false}
          control={({ describedBy }) => (
            <span className="flex items-center gap-3">
              <span aria-hidden className="text-(length:--text-ui) text-dp-text">
                {AGENTS[fleetCli].label}
              </span>
              {/* The question the gear menu asked: the CLIs listed, installed or not, and why one cannot carry a Fleet.
                  Named as the gear's row was: "Fleet agent: Claude…". */}
              <Button variant="outline" size="sm" aria-label={fleetT.menu(AGENTS[fleetCli].label)} aria-describedby={describedBy} onClick={() => void chooseFleetAgent()}>
                {s.hints.change}
              </Button>
            </span>
          )}
        />
      </SettingsGroup>
      <SettingsGroup label={s.groups.subagents}>
        <ToggleRow
          data-setting="subagent-terminals"
          label={t.subagentTerminals}
          hint={s.hints.subagentTerminals}
          checked={subagentTerminals}
          onCheckedChange={(on) => void setSubagentTerminalsSetting(on)}
        />
        <SettingRow
          data-setting="max-spawned"
          label={t.maxSpawned}
          hint={s.hints.maxSpawned}
          control={({ id, describedBy }) => (
            <Select value={String(maxSpawned)} onValueChange={(value) => void setMaxSpawned(Number(value))}>
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-20 font-mono tabular-nums">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MAX_SPAWNED_CHOICES.map((n) => (
                  <SelectItem key={n} value={String(n)} className="font-mono tabular-nums">
                    {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {/* On, a sub-agent that reported done and shrank to its card stops its process a minute later, its screen and conversation kept. */}
        <ToggleRow data-setting="stop-finished" label={t.stopFinished} hint={s.hints.stopFinished} checked={stopFinished} onCheckedChange={(on) => void setStopFinished(on)} />
      </SettingsGroup>
      <SettingsGroup label={s.groups.modelRouter}>
        {/* On, every agent routes by level unless a terminal's or a Fleet's switch is set off; its levels' models under it. */}
        <ToggleRow data-setting="model-router" label={t.modelRouter} hint={s.hints.modelRouter} checked={modelRouter} onCheckedChange={(on) => void setModelRouterOn(on)} />
        <ModelLevels />
      </SettingsGroup>
    </>
  );
}
