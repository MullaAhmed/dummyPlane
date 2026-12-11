import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { FolderOpen, Plus, SlidersHorizontal } from "lucide-react";
import { useClaudeExtensions, type ExtensionLists } from "@/canvas/ExtensionList";
import { rowOf, useInstalledExtras } from "@/canvas/CodexExtras";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { modelLabel } from "@/mission/router";
import { PanelTabsContent } from "@/components/PanelTabs";
import { EmptyPane, ListRow, SECTION_TAB_PANEL, SectionTabs, SIDE_LIST } from "@/settings/parts";
import { closeSettings } from "@/settings/settingsStore";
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
import { TemplateGallery } from "./TemplateGallery";
import { useProposals } from "./proposals";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

const NO_PRESETS: readonly AgentPreset[] = [];
type SectionTab = "presets" | "templates" | "proposals";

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
 * Its tabs (`SectionTabs`): the repo's presets, the templates they can start from, and what agents proposed, while
 * there is any; the repo's two defaults stand in the tabs' row.
 * `templates`: what the Templates tab offers, the registry's (`templates.ts`) unless a test gives its own.
 */
export default function AgentPresetsSection({ templates = AGENT_PRESET_TEMPLATES }: { templates?: readonly AgentPresetTemplate[] }) {
  const t = useMessages(agentPresetsMessages);
  const projectId = useProjects((s) => s.activeId);
  return (
    <div data-agent-presets className="flex min-h-0 flex-1 flex-col">
      {projectId ? (
        <ProjectPresets key={projectId} projectId={projectId} templates={templates} />
      ) : (
        // Presets are a repo's: with none open, say so and lead to the projects, which stand under this page.
        <EmptyPane
          icon={FolderOpen}
          title={t.noProjectTitle}
          actions={
            <Button type="button" variant="outline" size="sm" onClick={closeSettings}>
              {t.toProjects}
            </Button>
          }
        >
          {t.noProject}
        </EmptyPane>
      )}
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
  // The section's tabs: the repo's presets, the templates, and the agents' proposals while there is any.
  const proposals = useProposals(projectId);
  const [askedTab, setTab] = useState<SectionTab>("presets");
  // The last proposal answered: its tab goes, and the presets show.
  const tab = askedTab === "proposals" && proposals.length === 0 ? "presets" : askedTab;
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
      setTab("presets");
      setChosenId(note.presetId);
      setFreshId(note.presetId);
    } else if (note.kind === "edit") {
      setTab("presets");
      setChosenId(note.presetId);
    } else if (note.kind === "proposal") {
      setTab("proposals");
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
      // Added from the Templates tab: it is one of the repo's presets now, shown among them, chosen.
      setTab("presets");
      setChosenId(preset.id);
      setFocusId(preset.id);
    } else adding.current = false;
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
  // None yet: what is missing, what a preset is, and the two ways to make one: a blank one, or one of the templates,
  // a tab away. No empty list beside a blank editor, the line 500 px from the buttons that answer it.
  const body =
    presets.length === 0 ? (
      <EmptyPane
        data-presets-empty=""
        icon={SlidersHorizontal}
        title={t.empty}
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => void create()}>
              <Plus data-icon="inline-start" />
              {t.newPreset}
            </Button>
            {templates.length > 0 && (
              <Button type="button" variant="ghost" size="sm" data-browse-templates onClick={() => setTab("templates")} className="text-dp-text-2 hover:text-dp-text">
                {t.gallery.browse}
              </Button>
            )}
          </>
        }
      >
        {t.emptyLine}
      </EmptyPane>
    ) : (
      // A size container: the list gives way on a narrow section (a 960 px window, 176 px for it), so the editor's six
      // tabs, which must fit (PanelTabsList's line look never scrolls), keep their room beside it.
      <div className="@container flex min-h-0 flex-1">
        <div className={SIDE_LIST}>
          {/* A blank one from here; one from a template in the Templates tab, where each can be read first. */}
          <div className="flex shrink-0 flex-col items-stretch p-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void create()} className="justify-start">
              <Plus data-icon="inline-start" />
              {t.newPreset}
            </Button>
          </div>
          <ul aria-label={t.list} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {presets.map((preset) => (
              <li key={preset.id}>
                <PresetRow
                  preset={preset}
                  chosen={preset.id === chosen?.id}
                  isDefault={preset.id === defaultId}
                  isSubagentDefault={preset.id === subagentDefaultId}
                  onPick={() => setChosenId(preset.id)}
                  // The row takes the keyboard itself, once it is drawn: added from the Templates tab, it is drawn a render
                  // after the Presets tab is shown, too late for a look from here.
                  focus={preset.id === focusId}
                  onFocused={() => setFocusId(null)}
                />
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
      <SectionTabs
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: "presets", label: t.sectionTabs.presets, count: presets.length },
          ...(templates.length > 0 ? [{ value: "templates" as const, label: t.sectionTabs.templates, count: templates.length }] : []),
          ...(proposals.length > 0 ? [{ value: "proposals" as const, label: t.sectionTabs.proposals, count: proposals.length }] : []),
        ]}
        // The repo's two defaults, in the tabs' row: at the top of the section, in reach from every tab.
        aside={<DefaultPresetPickers inline projectId={projectId} selectClassName="w-40" />}
      >
        <PanelTabsContent value="presets" className={SECTION_TAB_PANEL}>
          {body}
        </PanelTabsContent>
        <PanelTabsContent value="templates" className={SECTION_TAB_PANEL}>
          <TemplateGallery templates={templates} presets={presets} onPick={setTemplate} />
        </PanelTabsContent>
        <PanelTabsContent value="proposals" className={SECTION_TAB_PANEL}>
          <PresetProposals projectId={projectId} focusId={proposalId} onFocused={proposalShown} />
        </PanelTabsContent>
      </SectionTabs>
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
function PresetRow(props: { preset: AgentPreset; chosen: boolean; isDefault: boolean; isSubagentDefault: boolean; onPick: () => void; focus: boolean; onFocused: () => void }) {
  const { preset, chosen, focus, onFocused } = props;
  const t = useMessages(agentPresetsMessages);
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focus) return;
    row.current?.focus();
    onFocused();
    // Once, when the row is owed the keyboard: `onFocused` is the parent's own, new at each of its renders.
  }, [focus]);
  const summary = [preset.model ? modelLabel(preset.model) : t.routerShort, ...presetCounts(preset, t.counts)].join(" · ");
  return (
    <ListRow
      ref={row}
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
