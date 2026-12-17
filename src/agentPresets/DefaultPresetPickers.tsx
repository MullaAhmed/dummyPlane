import { useId, type ReactNode } from "react";
import { AGENTS } from "@/agents/catalog";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { agentPresetsMessages } from "./messages";
import { Choice } from "./PresetEditor";
import { presetsChange } from "./save";
import { agentPresetsStore, useAgentPresets } from "./store";
import type { AgentPreset } from "./types";

/** The choice of none: neither default is set. */
const NONE = "__none__";
const NO_PRESETS: readonly AgentPreset[] = [];

/**
 * The repo's two defaults, each a plain picker with a "No preset" row (docs/design/agent-presets.md): the preset a new
 * terminal of the repo starts from (of its own CLI), and the preset a sub-agent gets when its spawner gives neither a
 * preset nor lists (Claude's alone: spawn_agent hands only those on). Each is named by what it does, in plain words
 * ("New terminals start from", "Sub-agents given no kit get"), where "Default" and "Sub-agents" floated in a tab bar
 * unexplained; the list's marks keep the short words. The one place they are set: Settings › Agent presets shows it in
 * a bar over its list (`inline`), the Presets pop-up at its foot. Nothing until the presets are read, nor in a repo with none.
 */
export function DefaultPresetPickers({ projectId, className, selectClassName = "w-44", inline = false }: { projectId: string; className?: string; selectClassName?: string; inline?: boolean }) {
  const t = useMessages(agentPresetsMessages);
  const ready = useAgentPresets((s) => s.status[projectId] === "ready");
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets ?? NO_PRESETS);
  const defaultId = useAgentPresets((s) => s.byProject[projectId]?.defaultId ?? null);
  const subagentDefaultId = useAgentPresets((s) => s.byProject[projectId]?.subagentDefaultId ?? null);
  if (!ready || presets.length === 0) return null;

  // Another CLI's preset says which, as the list's groups do.
  const option = (p: AgentPreset) => ({ value: p.id, label: p.agent === "claude" ? p.name : t.pickers.onCli(p.name, AGENTS[p.agent].label) });
  const none = { value: NONE, label: t.pickers.none };
  // A sub-agent takes Claude's presets alone; one of another CLI that holds the mark from before stays listed, to be seen.
  const forSubagents = presets.filter((p) => p.agent === "claude" || p.id === subagentDefaultId);
  const set = (which: "default" | "subagent", value: string) => {
    const store = agentPresetsStore.getState();
    const id = value === NONE ? null : value;
    void presetsChange(() => (which === "default" ? store.setDefault(projectId, id) : store.setSubagentDefault(projectId, id)));
  };
  return (
    <div
      role="group"
      aria-label={t.pickers.label}
      data-default-pickers
      className={cn(inline ? "flex min-w-0 flex-wrap items-center gap-x-6 gap-y-1.5" : "flex flex-col gap-1.5", className)}
    >
      <Pick data-default-picker="default" label={t.pickers.default} hint={t.defaultMarkHint} inline={inline}>
        {(id, describedBy) => <Choice id={id} describedBy={describedBy} value={defaultId ?? NONE} options={[none, ...presets.map(option)]} onChange={(value) => set("default", value)} className={selectClassName} />}
      </Pick>
      <Pick data-default-picker="subagent" label={t.pickers.subagents} hint={t.subagentMarkHint} inline={inline}>
        {(id, describedBy) => (
          <Choice id={id} describedBy={describedBy} value={subagentDefaultId ?? NONE} options={[none, ...forSubagents.map(option)]} onChange={(value) => set("subagent", value)} className={selectClassName} />
        )}
      </Pick>
    </div>
  );
}

/**
 * One default: its name, which says what it does, then its picker; in the pop-up the name at the left and the picker at
 * the right of the row. The longer hint goes to a screen reader: the name already says it to a person.
 */
function Pick({
  label,
  hint,
  inline,
  children,
  ...data
}: {
  label: string;
  hint: string;
  inline: boolean;
  children: (id: string, describedBy: string) => ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  return (
    <div {...data} className={cn("flex min-w-0 items-center gap-2", !inline && "justify-between gap-3")}>
      <label htmlFor={id} className="min-w-0 text-(length:--text-ui) leading-5 text-dp-text-2">
        {label}
      </label>
      <span className="shrink-0">{children(id, hintId)}</span>
      <span id={hintId} className="sr-only">
        {hint}
      </span>
    </div>
  );
}
