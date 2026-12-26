import { useEffect } from "react";
import { agentsStore, isAvailable, useAgents } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { geminiExtensionMessages } from "@/agents/geminiExtensionMessages";
import { AgentAccessSetting } from "@/chat/beside/browser/AgentAccess";
import { NativeBrowserRow } from "@/chat/beside/browser/NativeSetting";
import { setSelectCopy, useSelectCopy } from "@/app/selectCopySetting";
import { takeUsageAnswer } from "@/chat/usageAnswer";
import { useUsageRead } from "@/engine/usageRead";
import { linkGemini, refreshGeminiExtension, useGeminiExtension } from "@/agents/geminiExtension";
import { setDefaultChoice, takesDefault, useDefaultAgent, type DefaultChoice } from "@/agents/defaultAgent";
import { setModelRouterOn, useModelRouter } from "@/app/modelRouterSetting";
import { MAX_SPAWNED_CHOICES, setCodexGuardSetting, setLowPriority, setMaxSpawned, setStopFinished, setStopIdle, setSubagentTerminalsSetting, useSubagentSettings } from "@/app/subagentSettings";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { AGENT_IDS } from "@/ipc/pty";
import { isWindows } from "@/lib/platform";
import { openMemory } from "@/memory/memoryStore";
import { memoryMessages } from "@/memory/messages";
import { shellMessages } from "@/shell/messages";
import { useProjects } from "@/store/projects";
import { settingsMessages } from "../messages";
import { openSettings } from "../settingsStore";
import { ModelLevels } from "../ModelLevels";
import { MoreAbout } from "../MoreAbout";
import { FullAutoGroup } from "./FullAutoGroup";
import { RouterFollowRow } from "./RouterFollowRow";
import { GroupBlock, SETTING_HINT, SettingRow, SettingsGroup, ToggleRow } from "../parts";

/**
 * Agents: what a launch starts, how sub-agents run, and the model router with its models by level, and the way to where
 * routing is steered in words (the Memory tab's instructions). The CLI the Fleet runs on is with the Fleets
 * (`FleetAgentRow`, Settings > Fleet types).
 * In the order they are used; Auto mode, which lets agents go on without asking, is last.
 */
export function AgentsSection() {
  const t = useMessages(shellMessages).settings;
  const s = useMessages(settingsMessages);
  const subagentTerminals = useSubagentSettings((state) => state.terminals);
  const codexGuard = useSubagentSettings((state) => state.codexGuard);
  const copyOnSelect = useSelectCopy();
  const usageRead = useUsageRead() === "allowed";
  const maxSpawned = useSubagentSettings((state) => state.maxSpawned);
  const stopFinished = useSubagentSettings((state) => state.stopFinished);
  const stopIdle = useSubagentSettings((state) => state.stopIdle);
  const lowPriority = useSubagentSettings((state) => state.lowPriority);
  const lowPriorityLive = useSubagentSettings((state) => state.lowPriorityLive);
  const modelRouter = useModelRouter((state) => state.on);
  const guidance = useMessages(memoryMessages).pointer;
  // The instructions are written in a project's Memory tab: with none open, the row says so and its button rests.
  const inProject = useProjects((state) => state.view === "project" && state.activeId !== null);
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
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-auto max-w-56 min-w-32">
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
        <p data-setting="default-preset-pointer" className={`${SETTING_HINT} pb-3`}>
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
      <FullAutoGroup />
      <SettingsGroup label={s.groups.modelRouter}>
        {/* On, every agent routes by level unless a terminal's or a Fleet's switch is set off; its levels' models under it. */}
        <ToggleRow data-setting="model-router" label={t.modelRouter} hint={s.hints.modelRouter} checked={modelRouter} onCheckedChange={(on) => void setModelRouterOn(on)} />
        <RouterFollowRow />
        <GroupBlock>
          <ModelLevels />
        </GroupBlock>
        {/* What no list can say ("searches to the cheapest, design to the strongest") is an instruction: agents read it before they hand work out. */}
        <SettingRow
          data-setting="routing-guidance"
          label={guidance.label}
          hint={inProject ? guidance.line : guidance.noProject}
          labels={false}
          control={({ describedBy }) => (
            <Button type="button" variant="outline" size="sm" aria-describedby={describedBy} disabled={!inProject} onClick={() => openMemory("instructions")}>
              {guidance.open}
            </Button>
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
        {/* Rust adds the check on Windows alone (`codex_guard_hooks`): elsewhere the switch would do nothing. */}
        {isWindows() && (
          <ToggleRow data-setting="codex-guard" label={t.codexGuard} hint={<MoreAbout line={s.codexGuard.front} more={s.codexGuard.more} paragraphs={s.codexGuard.rules.split("\n\n")} />} checked={codexGuard} onCheckedChange={(on) => void setCodexGuardSetting(on)} />
        )}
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
        {/* On, a Claude agent idle ten minutes with nothing running behind it stops, its screen and conversation kept; a message wakes it. */}
        <ToggleRow data-setting="stop-idle" label={t.stopIdle} hint={s.hints.stopIdle} checked={stopIdle} onCheckedChange={(on) => void setStopIdle(on)} />
        {/* On, an agent's terminal and all it starts run below the person's own programs; where a change waits for the next start, the hint says so. */}
        <ToggleRow
          data-setting="low-priority"
          label={t.lowPriority}
          hint={lowPriorityLive ? s.hints.lowPriority : s.hints.lowPriorityNextStart}
          checked={lowPriority}
          onCheckedChange={(on) => void setLowPriority(on)}
        />
      </SettingsGroup>
      <SettingsGroup label={s.groups.selecting}>
        <ToggleRow data-setting="copy-on-select" label={s.copyOnSelect} hint={s.hints.copyOnSelect} checked={copyOnSelect} onCheckedChange={(on) => void setSelectCopy(on)} />
        <ToggleRow data-setting="usage-read" label={s.usageRead} hint={s.hints.usageRead} checked={usageRead} onCheckedChange={(on) => void takeUsageAnswer(on ? "allowed" : "denied")} />
      </SettingsGroup>
      <AgentAccessSetting>
        <NativeBrowserRow />
      </AgentAccessSetting>
    </>
  );
}
