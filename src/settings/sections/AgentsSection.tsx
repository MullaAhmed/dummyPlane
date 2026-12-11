import { useEffect } from "react";
import { agentsStore, isAvailable, useAgents } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { geminiExtensionMessages } from "@/agents/geminiExtensionMessages";
import { linkGemini, refreshGeminiExtension, useGeminiExtension } from "@/agents/geminiExtension";
import { setDefaultChoice, takesDefault, useDefaultAgent, type DefaultChoice } from "@/agents/defaultAgent";
import { setModelRouterOn, useModelRouter } from "@/app/modelRouterSetting";
import { MAX_SPAWNED_CHOICES, setMaxSpawned, setStopFinished, setSubagentTerminalsSetting, useSubagentSettings } from "@/app/subagentSettings";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { chooseFleetAgent, fleetAgent, useFleetAgent } from "@/fleet/fleetAgent";
import { fleetMessages } from "@/fleet/messages";
import { useMessages } from "@/i18n";
import { AGENT_IDS } from "@/ipc/pty";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { openSettings } from "../settingsStore";
import { ModelLevels } from "../ModelLevels";
import { GroupBlock, SETTING_HINT, SettingRow, SettingsGroup, ToggleRow } from "../parts";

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
  const defaultChoice = useDefaultAgent((state) => state.choice);
  const agents = useAgents((state) => state.agents);
  const agentsKnown = useAgents((state) => state.loaded);
  // Which CLIs are on this PC greys the others: looked for once, if nothing has yet (nothing is greyed before it knows).
  useEffect(() => {
    if (!agentsStore.getState().loaded) void agentsStore.getState().load().catch(() => undefined);
  }, []);
  // Gemini's extension: its row shows where Gemini is installed, and reads whether it is linked once.
  const geminiT = useMessages(geminiExtensionMessages);
  const geminiLinked = useGeminiExtension((state) => state.linked);
  const geminiHere = isAvailable(agents, "gemini");
  useEffect(() => {
    if (geminiHere) void refreshGeminiExtension();
  }, [geminiHere]);
  return (
    <>
      <SettingsGroup label={s.groups.launch}>
        {/* One part of the card: the Default agent and, under it with no rule between, where the default preset is set. */}
        <div>
        <SettingRow
          data-setting="default-agent"
          label={s.defaultAgent}
          hint={s.hints.defaultAgent}
          control={({ id, describedBy }) => (
            <Select value={defaultChoice} onValueChange={(value) => void setDefaultChoice(value as DefaultChoice)}>
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="last">{s.defaultLast}</SelectItem>
                {/* A CLI that is not on this PC stays listed, greyed by its ink, and says why on its row. */}
                {AGENT_IDS.filter(takesDefault).map((id) => {
                  const found = !agentsKnown || isAvailable(agents, id);
                  return (
                    <SelectItem key={id} value={id} disabled={!found} className="data-disabled:text-dp-text-3 data-disabled:opacity-100">
                      {AGENTS[id].label}
                      {!found && <span className="ml-2 text-xs"> · {s.defaultNotInstalled}</span>}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          )}
        />
        {/* Where people look first for "what does a new terminal start with" (NAV-02): the repo's presets answer it too. */}
        <p data-setting="default-preset-pointer" className={`${SETTING_HINT} px-3 pb-2`}>
          {s.presetsPointer}{" "}
          <button
            type="button"
            onClick={() => void openSettings("agent-presets")}
            className="rounded-sm text-dp-accent-ink underline underline-offset-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
          >
            {s.presetsPointerLink}
          </button>
        </p>
        </div>
        {geminiHere && (
          <SettingRow
            data-setting="gemini-extension"
            label={geminiT.rowLabel(AGENTS.gemini.label)}
            hint={geminiT.rowHint(AGENTS.gemini.label)}
            control={() =>
              geminiLinked ? (
                <span className="text-(length:--text-ui) text-dp-text-2">{geminiT.rowLinked}</span>
              ) : (
                <Button size="sm" variant="outline" onClick={() => void linkGemini()}>
                  {geminiT.rowLink}
                </Button>
              )
            }
          />
        )}
      </SettingsGroup>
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
                  Named as the gear's row was: "Fleet agent: <CLI>…". */}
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
        <GroupBlock>
          <ModelLevels />
        </GroupBlock>
      </SettingsGroup>
    </>
  );
}
