import { useEffect, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { useClaudeExtensions } from "@/canvas/ExtensionList";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { settingsMessages } from "@/settings/messages";
import { SectionTitle } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { useActiveFolder } from "@/store/workspaceFolder";
import { agentPresetsMessages } from "./messages";
import { Marks } from "./Marks";
import { PresetEditor } from "./PresetEditor";
import { freeName, presetCounts } from "./presetLists";
import { usePresetMissing } from "./presetMissing";
import { presetsChange } from "./save";
import { agentPresetsStore, useAgentPresets } from "./store";
import { TemplateDialog } from "./TemplateDialog";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

const NO_PRESETS: readonly AgentPreset[] = [];

/**
 * The Settings page's "Agent presets" section (docs/design/agent-presets.md): the presets of the repo on screen,
 * listed down its left like the Notes page's files, the chosen one edited on its right in tabs. A "full" section of
 * the registry (`src/settings/sections.tsx`): it lays out the whole right side, names itself, and scrolls its parts.
 * `templates`: what "New from template" offers, the registry's (`templates.ts`) unless a test gives its own.
 */
export default function AgentPresetsSection({ templates = AGENT_PRESET_TEMPLATES }: { templates?: readonly AgentPresetTemplate[] }) {
  const t = useMessages(agentPresetsMessages);
  const label = useMessages(settingsMessages).sections.agentPresets;
  const projectId = useProjects((s) => s.activeId);
  return (
    <div data-agent-presets className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-6 pt-5 pb-4">
        <SectionTitle>{label}</SectionTitle>
        <p className="mt-1 max-w-2xl text-xs text-dp-text-2">{t.what}</p>
      </div>
      {projectId ? <ProjectPresets key={projectId} projectId={projectId} templates={templates} /> : <EmptyState>{t.noProject}</EmptyState>}
    </div>
  );
}

function ProjectPresets({ projectId, templates }: { projectId: string; templates: readonly AgentPresetTemplate[] }) {
  const t = useMessages(agentPresetsMessages);
  const status = useAgentPresets((s) => s.status[projectId]);
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets ?? NO_PRESETS);
  const defaultId = useAgentPresets((s) => s.byProject[projectId]?.defaultId ?? null);
  const subagentDefaultId = useAgentPresets((s) => s.byProject[projectId]?.subagentDefaultId ?? null);
  const [attempt, setAttempt] = useState(0);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [template, setTemplate] = useState<AgentPresetTemplate | null>(null);
  // Where a terminal started from a preset would launch: its lists, and what it would go without, are read there.
  const cwd = useActiveFolder().folder;
  const chosen = presets.find((p) => p.id === chosenId) ?? presets[0];
  const { lists, retry } = useClaudeExtensions(cwd, undefined, chosen !== undefined && cwd !== "");
  const missing = usePresetMissing(cwd, chosen);

  useEffect(() => {
    void agentPresetsStore.getState().load(projectId);
  }, [projectId, attempt]);

  const create = async () => {
    const preset = await presetsChange(() => agentPresetsStore.getState().create(projectId, { name: freeName(t.newName, agentPresetsStore.getState().list(projectId)) }));
    if (!preset) return;
    setChosenId(preset.id);
    setFreshId(preset.id);
  };
  const addTemplate = async (from: AgentPresetTemplate) => {
    setTemplate(null);
    const preset = await presetsChange(() =>
      agentPresetsStore.getState().create(projectId, { ...from.preset, name: freeName(from.preset.name.trim() || t.newName, agentPresetsStore.getState().list(projectId)) }),
    );
    if (preset) setChosenId(preset.id);
  };
  const duplicate = async (preset: AgentPreset) => {
    const copy = await presetsChange(() => agentPresetsStore.getState().duplicate(projectId, preset.id));
    if (copy) setChosenId(copy.id);
  };
  const remove = async (preset: AgentPreset) => {
    const marked = preset.id === defaultId;
    const yes = await confirmAction({
      title: t.deleteTitle(preset.name),
      description: marked ? t.deleteDefault(preset.name) : t.deleteBody,
      confirm: t.deleteConfirm,
      cancel: t.cancel,
      destructive: true,
    });
    if (!yes) return;
    // The neighbour takes its place in the editor: the next one, else the one before.
    const list = agentPresetsStore.getState().list(projectId);
    const at = list.findIndex((p) => p.id === preset.id);
    const next = list[at + 1] ?? list[at - 1];
    await presetsChange(() => agentPresetsStore.getState().delete(projectId, preset.id));
    setChosenId(next?.id ?? null);
  };
  const mark = (preset: AgentPreset, which: "default" | "subagent", on: boolean) => {
    const store = agentPresetsStore.getState();
    // Each mark is on one preset at most: setting it here takes it off the one that had it.
    void presetsChange(() => (which === "default" ? store.setDefault(projectId, on ? preset.id : null) : store.setSubagentDefault(projectId, on ? preset.id : null)));
  };

  if (status === "error") {
    return (
      <div className="border-t border-dp-line p-4">
        <InlineProblem place="pane" title={t.readFailed} next={t.readNext} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      </div>
    );
  }
  if (status !== "ready") return <EmptyState grace>{t.reading}</EmptyState>;

  return (
    <div className="flex min-h-0 flex-1 border-t border-dp-line">
      <div className="flex w-64 shrink-0 flex-col border-r border-dp-line">
        <div className="flex shrink-0 flex-wrap items-center gap-1 p-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void create()}>
            <Plus data-icon="inline-start" />
            {t.newPreset}
          </Button>
          <TemplateMenu templates={templates} onPick={setTemplate} />
        </div>
        <ul aria-label={t.list} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {presets.length === 0 ? (
            <li>
              <EmptyState place="list">{t.empty}</EmptyState>
            </li>
          ) : (
            presets.map((preset) => (
              <li key={preset.id}>
                <PresetRow preset={preset} chosen={preset.id === chosen?.id} isDefault={preset.id === defaultId} isSubagentDefault={preset.id === subagentDefaultId} onPick={() => setChosenId(preset.id)} />
              </li>
            ))
          )}
        </ul>
      </div>
      {chosen ? (
        <PresetEditor
          key={chosen.id}
          projectId={projectId}
          preset={chosen}
          isDefault={chosen.id === defaultId}
          isSubagentDefault={chosen.id === subagentDefaultId}
          cwd={cwd}
          lists={lists}
          onRetryLists={retry}
          missing={missing}
          fresh={chosen.id === freshId}
          onDuplicate={() => void duplicate(chosen)}
          onDelete={() => void remove(chosen)}
          onMark={(which, on) => mark(chosen, which, on)}
        />
      ) : (
        <EmptyState>{presets.length === 0 ? t.what : t.pickOne}</EmptyState>
      )}
      <TemplateDialog template={template} cwd={cwd} onAdd={(from) => void addTemplate(from)} onClose={() => setTemplate(null)} />
    </div>
  );
}

/**
 * A preset in the list: its name and its marks, then what it sets up in a quiet line. A row of the list, not a
 * control: the chosen one wears the selection's tint, and the fill snaps under the pointer (docs/design-system.md, Motion).
 */
function PresetRow(props: { preset: AgentPreset; chosen: boolean; isDefault: boolean; isSubagentDefault: boolean; onPick: () => void }) {
  const { preset, chosen } = props;
  const t = useMessages(agentPresetsMessages);
  const summary = [preset.model ? modelLabel(preset.model) : t.routerShort, ...presetCounts(preset, t.counts)].join(" · ");
  return (
    <button
      type="button"
      data-preset={preset.id}
      aria-current={chosen}
      onClick={props.onPick}
      className={cn(
        "block w-full rounded-md px-2 py-1.5 text-left hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset",
        chosen && "bg-dp-accent-soft hover:bg-dp-accent-soft dp-on-soft",
      )}
    >
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-(length:--text-ui) leading-5 text-dp-text">{preset.name}</span>
        <Marks isDefault={props.isDefault} isSubagentDefault={props.isSubagentDefault} />
      </span>
      <span className="block truncate text-xs text-dp-text-3">{summary}</span>
    </button>
  );
}

/**
 * "New from template": the registry's templates, each with its line. Picking one shows what it sets up before it is
 * added. With none yet, the menu says so on a row greyed by its ink (docs/design-system.md, Disabled).
 */
function TemplateMenu({ templates, onPick }: { templates: readonly AgentPresetTemplate[]; onPick: (template: AgentPresetTemplate) => void }) {
  const t = useMessages(agentPresetsMessages);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="text-dp-text-2 hover:text-dp-text">
          {t.fromTemplate}
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {templates.length === 0 ? (
          <DropdownMenuItem disabled className="data-disabled:text-dp-text-3 data-disabled:opacity-100">
            {t.noTemplates}
          </DropdownMenuItem>
        ) : (
          templates.map((template) => (
            <DropdownMenuItem key={template.id} data-template={template.id} onSelect={() => onPick(template)} className="flex-col items-start gap-0">
              <span className="text-(length:--text-ui) text-dp-text">{template.preset.name}</span>
              <span className="text-xs text-dp-text-2">{template.description}</span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
