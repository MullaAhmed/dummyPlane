import { AGENTS } from "@/agents/catalog";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { InlinePick, SettingRow } from "@/settings/parts";
import { agentPresetsMessages } from "./messages";
import { Choice } from "./PresetEditor";
import { presetsChange } from "./save";
import { agentPresetsStore, useAgentPresets } from "./store";
import type { AgentPreset } from "./types";

/** The choice of none: neither default is set. */
const NONE = "__none__";
const NO_PRESETS: readonly AgentPreset[] = [];

/**
 * The repo's two defaults, each a plain picker with a None row (docs/design/agent-presets.md; NAV-02 of the Settings
 * audit of 2026-12-11): Default, the preset a new terminal of the repo starts from (of its own CLI), and Sub-agents,
 * the preset a sub-agent gets when its spawner gives neither a preset nor lists (Claude's alone: spawn_agent hands
 * only those on). Self-contained: Settings › Agent presets shows it in one line beside its tabs (`inline`), and the
 * Presets pop-up over its list, in the settings' own rows (`SettingRow`). Nothing until the presets are read, and
 * nothing in a repo with none.
 */
export function DefaultPresetPickers({ projectId, className, selectClassName = "w-48", inline = false }: { projectId: string; className?: string; selectClassName?: string; inline?: boolean }) {
  const t = useMessages(agentPresetsMessages);
  const ready = useAgentPresets((s) => s.status[projectId] === "ready");
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets ?? NO_PRESETS);
  const defaultId = useAgentPresets((s) => s.byProject[projectId]?.defaultId ?? null);
  const subagentDefaultId = useAgentPresets((s) => s.byProject[projectId]?.subagentDefaultId ?? null);
  if (!ready || presets.length === 0) return null;

  // Another CLI's preset says which, as its row in the list does by its mark.
  const option = (p: AgentPreset) => ({ value: p.id, label: p.agent === "claude" ? p.name : t.pickers.onCli(p.name, AGENTS[p.agent].label) });
  const none = { value: NONE, label: t.pickers.none };
  // A sub-agent takes Claude's presets alone; one of another CLI that holds the mark from before stays listed, to be seen.
  const forSubagents = presets.filter((p) => p.agent === "claude" || p.id === subagentDefaultId);
  const set = (which: "default" | "subagent", value: string) => {
    const store = agentPresetsStore.getState();
    const id = value === NONE ? null : value;
    void presetsChange(() => (which === "default" ? store.setDefault(projectId, id) : store.setSubagentDefault(projectId, id)));
  };

  // In one line, beside the section's tabs, under the same two names as the list's marks: each hint goes to a screen reader.
  if (inline) {
    return (
      <div role="group" aria-label={t.pickers.label} data-default-pickers className={cn("flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1", className)}>
        <InlinePick
          data-default-picker="default"
          label={t.pickers.default}
          hint={t.defaultMarkHint}
          control={({ id, describedBy }) => <Choice id={id} describedBy={describedBy} value={defaultId ?? NONE} options={[none, ...presets.map(option)]} onChange={(value) => set("default", value)} className={selectClassName} />}
        />
        <InlinePick
          data-default-picker="subagent"
          label={t.pickers.subagents}
          hint={t.subagentMarkHint}
          control={({ id, describedBy }) => (
            <Choice id={id} describedBy={describedBy} value={subagentDefaultId ?? NONE} options={[none, ...forSubagents.map(option)]} onChange={(value) => set("subagent", value)} className={selectClassName} />
          )}
        />
      </div>
    );
  }
  return (
    <div role="group" aria-label={t.pickers.label} data-default-pickers className={cn("flex flex-col", className)}>
      <SettingRow
        data-default-picker="default"
        label={t.pickers.default}
        hint={t.defaultMarkHint}
        control={({ id, describedBy }) => <Choice id={id} describedBy={describedBy} value={defaultId ?? NONE} options={[none, ...presets.map(option)]} onChange={(value) => set("default", value)} className={selectClassName} />}
      />
      <SettingRow
        data-default-picker="subagent"
        label={t.pickers.subagents}
        hint={t.subagentMarkHint}
        control={({ id, describedBy }) => (
          <Choice id={id} describedBy={describedBy} value={subagentDefaultId ?? NONE} options={[none, ...forSubagents.map(option)]} onChange={(value) => set("subagent", value)} className={selectClassName} />
        )}
      />
    </div>
  );
}
