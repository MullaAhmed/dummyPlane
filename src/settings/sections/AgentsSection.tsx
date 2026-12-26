import { AgentAccessSetting } from "@/chat/beside/browser/AgentAccess";
import { NativeBrowserRow } from "@/chat/beside/browser/NativeSetting";
import { setSelectCopy, useSelectCopy } from "@/app/selectCopySetting";
import { takeUsageAnswer } from "@/chat/usageAnswer";
import { useUsageRead } from "@/engine/usageRead";
import { setModelRouterOn, useModelRouter } from "@/app/modelRouterSetting";
import { MAX_SPAWNED_CHOICES, setLowPriority, setMaxSpawned, setStopFinished, setStopIdle, setSubagentTerminalsSetting, useSubagentSettings } from "@/app/subagentSettings";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { openMemory } from "@/memory/memoryStore";
import { ModelProxyGroup } from "@/modelProxy/ModelProxyGroup";
import { memoryMessages } from "@/memory/messages";
import { shellMessages } from "@/shell/messages";
import { useProjects } from "@/store/projects";
import { settingsMessages } from "../messages";
import { ModelLevels } from "../ModelLevels";
import { AdvancedGroup } from "./AdvancedGroup";
import { FullAutoGroup } from "./FullAutoGroup";
import { RouterFollowRow } from "./RouterFollowRow";
import { GroupBlock, SettingRow, SettingsGroup, ToggleRow } from "../parts";

/**
 * Agents: the model router with its models by level and the way to where routing is steered in words (the Memory tab's
 * instructions), the person's own model proxy, how sub-agents run, and, folded at the end, which tool runs (`AdvancedGroup`).
 */
export function AgentsSection() {
  const t = useMessages(shellMessages).settings;
  const s = useMessages(settingsMessages);
  const subagentTerminals = useSubagentSettings((state) => state.terminals);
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
  return (
    <>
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
      <ModelProxyGroup />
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
      <AdvancedGroup />
    </>
  );
}
