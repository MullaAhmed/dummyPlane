import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useStore } from "zustand";
import { FolderOpen, LayoutTemplate, Plus, SlidersHorizontal } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { useClaudeExtensions, type ExtensionLists } from "@/canvas/ExtensionList";
import { rowOf, useInstalledExtras } from "@/canvas/CodexExtras";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Tag } from "@/components/Tag";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { KIT_DETAIL, KIT_PAGE, KIT_SCROLL, KitGroup, KitSide, useKitSearch } from "@/libraryPage/kitParts";
import { closeLibrary } from "@/libraryPage/libraryPageStore";
import { libraryPageMessages } from "@/libraryPage/messages";
import { modelLabel } from "@/mission/router";
import { EmptyPane, ListRow, SectionActions } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { useActiveFolder } from "@/store/workspaceFolder";
import { createBlankPreset, createPresetFromTemplate } from "./createPreset";
import { agentPresetsMessages } from "./messages";
import { Marks } from "./Marks";
import { PresetEditor } from "./PresetEditor";
import { ProposalCard } from "./ProposalCard";
import { presetFacts } from "./presetLists";
import { usePresetMissing } from "./presetMissing";
import { presetsIntentStore, takePresetsIntent } from "./presetsIntentStore";
import { presetsChange } from "./save";
import { agentPresetsStore, useAgentPresets } from "./store";
import { useProposals } from "./proposals";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import { TemplatePage } from "./TemplatePage";
import { presetPurpose, type AgentPreset } from "./types";

const NO_PRESETS: readonly AgentPreset[] = [];

/** What the right side shows: a preset's page, an agent's proposal to answer, or a template to read. */
type Chosen = { kind: "preset"; id: string } | { kind: "proposal"; id: string } | { kind: "template"; id: string };
type Scope = "all" | "project" | "templates";

/** What Codex finds in the folder, as the editor's lists take it (its kinds are Claude's: `mcp`, and no subagents). */
function codexListsOf({ listing, retry }: ReturnType<typeof useInstalledExtras>): { lists: ExtensionLists; retry: () => void } {
  if (listing.state !== "ready") return { lists: listing, retry };
  const { skills, plugins, mcpServers } = listing.installed;
  return { lists: { state: "ready", data: { skills: skills.map(rowOf), plugins: plugins.map(rowOf), mcp: mcpServers.map(rowOf), agents: [] } }, retry };
}

/**
 * The Library's "Presets" (docs/design/agent-presets.md), laid out as its other lists (`libraryPage/kitParts.tsx`): the
 * presets of the repo on screen, agents' proposals over them, the templates under them; at the right, what the chosen
 * row holds. "New preset" makes a blank one. `templates`: the registry's (`templates.ts`) unless a test gives its own.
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
            <Button type="button" variant="outline" size="sm" onClick={closeLibrary}>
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
  const l = useMessages(libraryPageMessages);
  const status = useAgentPresets((s) => s.status[projectId]);
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets ?? NO_PRESETS);
  const defaultId = useAgentPresets((s) => s.byProject[projectId]?.defaultId ?? null);
  const subagentDefaultId = useAgentPresets((s) => s.byProject[projectId]?.subagentDefaultId ?? null);
  const proposals = useProposals(projectId);
  const [attempt, setAttempt] = useState(0);
  const [asked, setChosen] = useState<Chosen | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const search = useKitSearch<Scope>("all");
  // The proposal the toast's Review asked for: its card brought into view once.
  const [proposalFocus, setProposalFocus] = useState<string | null>(null);
  // What the right side shows: what was chosen while it still exists, else the first preset (an answered proposal goes).
  const chosen: Chosen | null =
    asked?.kind === "proposal" && proposals.some((p) => p.id === asked.id)
      ? asked
      : asked?.kind === "preset" && presets.some((p) => p.id === asked.id)
        ? asked
        : asked?.kind === "template" && templates.some((x) => x.id === asked.id)
          ? asked
        : presets[0]
          ? { kind: "preset", id: presets[0].id }
          : proposals[0]
            ? { kind: "proposal", id: proposals[0].id }
            : null;
  const template = chosen?.kind === "template" ? templates.find((x) => x.id === chosen.id) : undefined;
  const preset = chosen?.kind === "preset" ? presets.find((p) => p.id === chosen.id) : undefined;
  const proposal = chosen?.kind === "proposal" ? proposals.find((p) => p.id === chosen.id) : undefined;
  // Where a terminal started from a preset would launch: its lists, and what it would go without, are read there.
  const cwd = useActiveFolder().folder;
  // The lists of the preset's own CLI: Claude's from its folder and profile, Codex's from what it finds in the folder.
  const claudeLists = useClaudeExtensions(cwd, undefined, preset?.agent === "claude" && cwd !== "");
  const codexLists = useInstalledExtras("codex", cwd, preset?.agent === "codex" && cwd !== "");
  const { lists, retry } = preset?.agent === "codex" ? codexListsOf(codexLists) : claudeLists;
  // What a launch would go without is Claude's own reckoning: the other CLIs' lists show what they miss.
  const missing = usePresetMissing(cwd, preset?.agent === "claude" ? preset : undefined);

  useEffect(() => {
    void agentPresetsStore.getState().load(projectId);
  }, [projectId, attempt]);

  // What another surface asked for (`presetsIntentStore`: the Presets pop-up, a terminal's Edit, a toast's Review), read
  // once, when the section mounts or the note changes.
  const [owesBlank, setOwesBlank] = useState(false);
  const intent = useStore(presetsIntentStore, (s) => s.intent);
  useEffect(() => {
    if (!intent) return;
    const note = takePresetsIntent();
    if (!note || note.projectId !== projectId) return;
    if (note.kind === "fresh") {
      setChosen({ kind: "preset", id: note.presetId });
      setFreshId(note.presetId);
    } else if (note.kind === "edit") {
      setChosen({ kind: "preset", id: note.presetId });
    } else if (note.kind === "proposal") {
      setChosen({ kind: "proposal", id: note.proposalId });
      setProposalFocus(note.proposalId);
    } else if (note.kind === "new") {
      if (agentPresetsStore.getState().status[projectId] === "ready") void createBlank();
      else setOwesBlank(true);
    } else {
      setChosen({ kind: "template", id: note.templateId });
    }
    // Once per note: `createBlank` is new at each render.
  }, [intent, projectId, templates]);
  // A blank one asked for before the presets were read: made once they are.
  useEffect(() => {
    if (!owesBlank || status !== "ready") return;
    setOwesBlank(false);
    void createBlank();
  }, [owesBlank, status]);

  // A preset made from a template takes the keyboard on its row; a blank one, in its name.
  const [focusId, setFocusId] = useState<string | null>(null);
  // The first preset is the list's own choice as soon as the store holds it: its editor waits until it is known as new,
  // or it would open without the keyboard in its name.
  const [making, setMaking] = useState(false);
  const createBlank = async () => {
    if (making) return;
    setMaking(true);
    const made = await createBlankPreset(projectId);
    setMaking(false);
    if (!made) return;
    search.reset();
    setChosen({ kind: "preset", id: made.id });
    setFreshId(made.id);
  };
  const addTemplate = async (from: AgentPresetTemplate) => {
    const made = await presetsChange(() => createPresetFromTemplate(projectId, from));
    if (!made) return;
    search.reset();
    setChosen({ kind: "preset", id: made.id });
    setFocusId(made.id);
  };
  const duplicate = async (of: AgentPreset) => {
    const copy = await presetsChange(() => agentPresetsStore.getState().duplicate(projectId, of.id));
    if (copy) setChosen({ kind: "preset", id: copy.id });
  };
  const remove = async (of: AgentPreset) => {
    const marked = of.id === defaultId;
    const yes = await confirmAction({
      title: t.deleteTitle(of.name),
      description: marked ? t.deleteDefault(of.name) : t.deleteBody,
      confirm: t.deleteConfirm,
      cancel: t.cancel,
      destructive: true,
    });
    if (!yes) return;
    // The neighbour takes its place: the next one, else the one before.
    const list = agentPresetsStore.getState().list(projectId);
    const at = list.findIndex((p) => p.id === of.id);
    const next = list[at + 1] ?? list[at - 1];
    const was = { isDefault: marked, isSubagentDefault: of.id === subagentDefaultId };
    const gone = await presetsChange(() => agentPresetsStore.getState().delete(projectId, of.id).then(() => true));
    setChosen(next ? { kind: "preset", id: next.id } : null);
    if (!gone) return;
    const undo = async () => {
      const back = await presetsChange(() => agentPresetsStore.getState().restore(projectId, of, at, was).then(() => true));
      if (back) setChosen({ kind: "preset", id: of.id });
    };
    toast.success(t.deleted(of.name), { action: { label: t.undo, onClick: () => void undo() } });
  };

  if (status === "error") {
    return (
      <div className="p-6">
        <InlineProblem place="pane" title={t.readFailed} next={t.readNext} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      </div>
    );
  }
  if (status !== "ready") return <EmptyState grace>{t.reading}</EmptyState>;

  const { matches } = search;
  const shownProposals = search.scope === "templates" ? [] : proposals.filter((p) => matches(p.presetName, p.agentName));
  const shownPresets = search.scope === "templates" ? [] : presets.filter((p) => matches(p.name, presetPurpose(p)));
  const shownTemplates = search.scope === "project" ? [] : templates.filter((x) => matches(x.preset.name, x.description(t), t.templateShorts[x.id]));
  return (
    <>
      <SectionActions>
        <Button type="button" size="sm" data-new-preset disabled={making} onClick={() => void createBlank()}>
          <Plus data-icon="inline-start" />
          {t.newPresetOpen}
        </Button>
      </SectionActions>
      <div className={KIT_PAGE}>
        <KitSide
          label={t.list}
          searchLabel={l.search.presets}
          search={search}
          scopes={[
            { value: "all", label: l.all },
            { value: "project", label: l.inProject },
            ...(templates.length > 0 ? [{ value: "templates" as const, label: l.templates }] : []),
          ]}
          nothing={shownProposals.length + shownPresets.length + shownTemplates.length === 0}
        >
          <KitGroup
            id="proposals"
            label={t.listGroups.proposals}
            items={shownProposals}
            row={(p) => (
              <li key={p.id}>
                <ListRow
                  data-proposal-item={p.id}
                  aria-current={chosen?.kind === "proposal" && chosen.id === p.id}
                  chosen={chosen?.kind === "proposal" && chosen.id === p.id}
                  name={p.presetName}
                  nameAside={<Tag className="text-dp-wait">{t.proposals.review}</Tag>}
                  summary={p.kind === "create" ? t.proposedCreate(p.agentName) : t.proposedUpdate(p.agentName)}
                  onClick={() => setChosen({ kind: "proposal", id: p.id })}
                />
              </li>
            )}
          />
          <KitGroup
            id="project"
            label={l.inProject}
            items={shownPresets}
            none={presets.length === 0 && search.scope !== "templates" && !search.query.trim() ? l.noneYet : undefined}
            row={(p) => (
              <li key={p.id}>
                <PresetRow
                  preset={p}
                  chosen={chosen?.kind === "preset" && chosen.id === p.id}
                  isDefault={p.id === defaultId}
                  isSubagentDefault={p.id === subagentDefaultId}
                  onPick={() => setChosen({ kind: "preset", id: p.id })}
                  // The row takes the keyboard itself, once it is drawn: added from a template, it is drawn a render later.
                  focus={p.id === focusId}
                  onFocused={() => setFocusId(null)}
                />
              </li>
            )}
          />
          <KitGroup
            id="templates"
            label={l.templates}
            items={shownTemplates}
            row={(x) => (
              <li key={x.id}>
                <ListRow
                  data-template={x.id}
                  aria-current={template?.id === x.id}
                  chosen={template?.id === x.id}
                  name={x.preset.name}
                  summary={sentence(t.templateShorts[x.id] ?? x.description(t))}
                  onClick={() => setChosen({ kind: "template", id: x.id })}
                />
              </li>
            )}
          />
        </KitSide>
        {preset && !making ? (
          <PresetEditor
            key={preset.id}
            projectId={projectId}
            preset={preset}
            isDefault={preset.id === defaultId}
            isSubagentDefault={preset.id === subagentDefaultId}
            cwd={cwd}
            lists={lists}
            onRetryLists={retry}
            missing={missing}
            fresh={preset.id === freshId}
            onFreshDone={() => setFreshId(null)}
            onDuplicate={() => void duplicate(preset)}
            onDelete={() => void remove(preset)}
          />
        ) : proposal ? (
          <div data-proposal-pane className={KIT_DETAIL}>
            <div className={KIT_SCROLL}>
              <ProposalCard key={proposal.id} proposal={proposal} focus={proposal.id === proposalFocus} onFocused={() => setProposalFocus(null)} />
            </div>
          </div>
        ) : template ? (
          <TemplatePage key={template.id} template={template} presets={presets} cwd={cwd} onAdd={() => void addTemplate(template)} />
        ) : (
          // None yet, and nothing proposed: what a preset is, and the two ways to make one.
          <EmptyPane
            data-presets-empty=""
            icon={SlidersHorizontal}
            title={t.empty}
            actions={
              <>
                <Button type="button" variant="outline" size="sm" data-empty-blank onClick={() => void createBlank()}>
                  <Plus data-icon="inline-start" />
                  {t.newPresetOpen}
                </Button>
                {templates.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" data-browse-templates onClick={() => setChosen({ kind: "template", id: templates[0].id })} className="text-dp-text-2 hover:text-dp-text">
                    <LayoutTemplate data-icon="inline-start" />
                    {t.gallery.browse}
                  </Button>
                )}
              </>
            }
          >
            {t.emptyLine}
          </EmptyPane>
        )}
      </div>
    </>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A preset in the list: its name and marks, the tool it runs on when it is not Claude, and what it is for. */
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
  return (
    <ListRow
      ref={row}
      data-preset={preset.id}
      aria-current={chosen}
      chosen={chosen}
      name={preset.name}
      nameAside={
        <>
          <Marks isDefault={props.isDefault} isSubagentDefault={props.isSubagentDefault} />
          {preset.agent !== "claude" && <Tag data-preset-tool={preset.agent}>{AGENTS[preset.agent].label}</Tag>}
        </>
      }
      summary={presetPurpose(preset) || presetFacts(preset, t.counts, preset.model ? modelLabel(preset.model) : null) || sentence(t.create.blankShort)}
      onClick={props.onPick}
    />
  );
}
