import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { Plus } from "lucide-react";
import { useClaudeExtensions, type ExtensionLists } from "@/canvas/ExtensionList";
import { rowOf, useInstalledExtras } from "@/canvas/CodexExtras";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { modelLabel } from "@/mission/router";
import { ListRow, SIDE_LIST } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { useActiveFolder } from "@/store/workspaceFolder";
import { createBlankPreset, createPresetFromTemplate } from "./createPreset";
import { DefaultPresetPickers } from "./DefaultPresetPickers";
import { agentPresetsMessages } from "./messages";
import { Marks } from "./Marks";
import { PresetEditor } from "./PresetEditor";
import { PresetProposals } from "./ProposalCard";
import { presetCounts } from "./presetLists";
import { usePresetMissing } from "./presetMissing";
import { presetsIntentStore, takePresetsIntent } from "./presetsIntentStore";
import { presetsChange } from "./save";
import { agentPresetsStore, useAgentPresets } from "./store";
import { TemplateDialog } from "./TemplateDialog";
import { TemplateMenu } from "./TemplateMenu";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

const NO_PRESETS: readonly AgentPreset[] = [];

/** What Codex finds in the folder, as the editor's lists take it (its kinds are Claude's: `mcp`, and no subagents). */
function codexListsOf({ listing, retry }: ReturnType<typeof useInstalledExtras>): { lists: ExtensionLists; retry: () => void } {
  if (listing.state !== "ready") return { lists: listing, retry };
  const { skills, plugins, mcpServers } = listing.installed;
  return { lists: { state: "ready", data: { skills: skills.map(rowOf), plugins: plugins.map(rowOf), mcp: mcpServers.map(rowOf), agents: [] } }, retry };
}

/**
 * The Settings page's "Agent presets" section (docs/design/agent-presets.md): the presets of the repo on screen,
 * listed down its left like the Notes page's files, the chosen one edited on its right in tabs. A "full" section of
 * the registry (`src/settings/sections.tsx`): under the page's head, which names it, it lays out the whole right side
 * and scrolls its parts.
 * `templates`: what "New from template" offers, the registry's (`templates.ts`) unless a test gives its own.
 */
export default function AgentPresetsSection({ templates = AGENT_PRESET_TEMPLATES }: { templates?: readonly AgentPresetTemplate[] }) {
  const t = useMessages(agentPresetsMessages);
  const projectId = useProjects((s) => s.activeId);
  return (
    <div data-agent-presets className="flex min-h-0 flex-1 flex-col">
      {/* The repo's two defaults, first under the page's head (which names the section: DS-01), a hairline under them; nothing in a repo with no preset. */}
      {projectId && (
        <div className="shrink-0 border-dp-line px-6 has-[[data-default-pickers]]:border-b has-[[data-default-pickers]]:py-2">
          <DefaultPresetPickers key={projectId} projectId={projectId} className="max-w-2xl" />
        </div>
      )}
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
  // The proposal the toast's Review asked for: its card brought into view once.
  const [proposalId, setProposalId] = useState<string | null>(null);
  const proposalShown = useCallback(() => setProposalId(null), []);
  // Where a terminal started from a preset would launch: its lists, and what it would go without, are read there.
  const cwd = useActiveFolder().folder;
  const chosen = presets.find((p) => p.id === chosenId) ?? presets[0];
  // The lists of the preset's own CLI: Claude's from its folder and profile, Codex's from what it finds in the folder.
  const claudeLists = useClaudeExtensions(cwd, undefined, chosen?.agent === "claude" && cwd !== "");
  const codexLists = useInstalledExtras("codex", cwd, chosen?.agent === "codex" && cwd !== "");
  const { lists, retry } = chosen?.agent === "codex" ? codexListsOf(codexLists) : claudeLists;
  // What a launch would go without is Claude's own reckoning: the other CLIs' lists show what they miss.
  const missing = usePresetMissing(cwd, chosen?.agent === "claude" ? chosen : undefined);

  useEffect(() => {
    void agentPresetsStore.getState().load(projectId);
  }, [projectId, attempt]);

  // What the Presets pop-up asked for (`presetsIntentStore`), read once, when the section mounts or the note changes: a
  // preset it just created, chosen with its name field ready, or a template, its dialog showing as if picked here.
  const intent = useStore(presetsIntentStore, (s) => s.intent);
  useEffect(() => {
    if (!intent) return;
    const note = takePresetsIntent();
    if (!note || note.projectId !== projectId) return;
    if (note.kind === "fresh") {
      setChosenId(note.presetId);
      setFreshId(note.presetId);
    } else if (note.kind === "edit") {
      setChosenId(note.presetId);
    } else if (note.kind === "proposal") {
      setProposalId(note.proposalId);
    } else {
      setTemplate(templates.find((candidate) => candidate.id === note.templateId) ?? null);
    }
  }, [intent, projectId, templates]);

  const create = async () => {
    const preset = await createBlankPreset(projectId);
    if (!preset) return;
    setChosenId(preset.id);
    setFreshId(preset.id);
  };
  // A preset a template just added takes the keyboard on its row, once drawn: the dialog's Add has gone, and from the
  // empty state so has the button that opened it. The dialog's own return to its opener is held off meanwhile.
  const [focusId, setFocusId] = useState<string | null>(null);
  const adding = useRef(false);
  const addTemplate = async (from: AgentPresetTemplate) => {
    adding.current = true;
    setTemplate(null);
    const preset = await presetsChange(() => createPresetFromTemplate(projectId, from));
    if (preset) {
      setChosenId(preset.id);
      setFocusId(preset.id);
    } else adding.current = false;
  };
  useEffect(() => {
    if (!focusId) return;
    document.querySelector<HTMLElement>(`[data-agent-presets] button[data-preset="${focusId}"]`)?.focus();
    setFocusId(null);
  }, [focusId]);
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
      <div className="p-4">
        <InlineProblem place="pane" title={t.readFailed} next={t.readNext} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      </div>
    );
  }
  if (status !== "ready") return <EmptyState grace>{t.reading}</EmptyState>;

  // One place in the tree, whichever of the two below shows: the first preset added swaps them under it.
  const dialog = (
    <TemplateDialog
      template={template}
      cwd={cwd}
      onAdd={(from) => void addTemplate(from)}
      onClose={() => setTemplate(null)}
      onCloseAutoFocus={(event) => {
        if (!adding.current) return;
        adding.current = false;
        event.preventDefault();
      }}
    />
  );
  // None yet: one message in the middle, the two ways to make one under it, as the Presets pop-up says it. No empty
  // list beside a blank editor, the line 500 px from the buttons that answer it.
  const body =
    presets.length === 0 ? (
      <div data-presets-empty className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-xs text-dp-text-2">{t.empty}</p>
        <div className="flex flex-wrap items-center justify-center gap-1">
          <Button type="button" variant="outline" size="sm" onClick={() => void create()}>
            <Plus data-icon="inline-start" />
            {t.newPreset}
          </Button>
          <TemplateMenu templates={templates} onPick={setTemplate} />
        </div>
      </div>
    ) : (
      // A size container: the list gives way on a narrow section (a 960 px window, 176 px for it), so the editor's six
      // tabs, which must fit (PanelTabsList's line look never scrolls), keep their room beside it.
      <div className="@container flex min-h-0 flex-1">
        <div className={SIDE_LIST}>
          {/* The two ways to make one, stacked as wide as the list: side by side they wrap in its 256 px anyway. */}
          <div className="flex shrink-0 flex-col items-stretch gap-1 p-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void create()} className="justify-start">
              <Plus data-icon="inline-start" />
              {t.newPreset}
            </Button>
            <TemplateMenu templates={templates} onPick={setTemplate} className="justify-start" />
          </div>
          <ul aria-label={t.list} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {presets.map((preset) => (
              <li key={preset.id}>
                <PresetRow preset={preset} chosen={preset.id === chosen?.id} isDefault={preset.id === defaultId} isSubagentDefault={preset.id === subagentDefaultId} onPick={() => setChosenId(preset.id)} />
              </li>
            ))}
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
            onFreshDone={() => setFreshId(null)}
            onDuplicate={() => void duplicate(chosen)}
            onDelete={() => void remove(chosen)}
            onMark={(which, on) => mark(chosen, which, on)}
          />
        ) : (
          <EmptyState>{t.pickOne}</EmptyState>
        )}
      </div>
    );

  return (
    <>
      <PresetProposals projectId={projectId} focusId={proposalId} onFocused={proposalShown} />
      {body}
      {dialog}
    </>
  );
}

/**
 * A preset in the list: its name, then what it sets up in a quiet line with its marks after it. The page's list row
 * (`ListRow`, `src/settings/parts.tsx`): the name has the first line whole and is cut last, at the edge; the marks are
 * on the line under it, after the facts, as in the Presets pop-up: beside the name, in a list this narrow, they took its
 * room ("Frontend r…").
 */
function PresetRow(props: { preset: AgentPreset; chosen: boolean; isDefault: boolean; isSubagentDefault: boolean; onPick: () => void }) {
  const { preset, chosen } = props;
  const t = useMessages(agentPresetsMessages);
  const summary = [preset.model ? modelLabel(preset.model) : t.routerShort, ...presetCounts(preset, t.counts)].join(" · ");
  return (
    <ListRow
      data-preset={preset.id}
      aria-current={chosen}
      chosen={chosen}
      onClick={props.onPick}
      name={preset.name}
      summary={summary}
      summaryAside={<Marks isDefault={props.isDefault} isSubagentDefault={props.isSubagentDefault} />}
    />
  );
}
