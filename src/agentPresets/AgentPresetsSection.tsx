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
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { EmptyPane, LIST_GROUP_LABEL } from "@/settings/parts";
import { closeSettings } from "@/settings/settingsStore";
import { useProjects } from "@/store/projects";
import { useActiveFolder } from "@/store/workspaceFolder";
import { createBlankPreset, createPresetFromTemplate } from "./createPreset";
import { DefaultPresetPickers } from "./DefaultPresetPickers";
import { agentPresetsMessages } from "./messages";
import { Marks } from "./Marks";
import { BLANK, NewPresetDialog } from "./NewPresetDialog";
import { PresetEditor } from "./PresetEditor";
import { ProposalCard } from "./ProposalCard";
import { presetFacts } from "./presetLists";
import { usePresetMissing } from "./presetMissing";
import { presetsIntentStore, takePresetsIntent } from "./presetsIntentStore";
import { presetsChange } from "./save";
import { agentPresetsStore, useAgentPresets } from "./store";
import { useProposals, type PresetProposal } from "./proposals";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import { PRESET_AGENTS, presetPurpose, type AgentPreset } from "./types";

const NO_PRESETS: readonly AgentPreset[] = [];

/** What the right side shows: a preset's page, or an agent's proposal to answer. */
type Chosen = { kind: "preset"; id: string } | { kind: "proposal"; id: string };

/** What Codex finds in the folder, as the editor's lists take it (its kinds are Claude's: `mcp`, and no subagents). */
function codexListsOf({ listing, retry }: ReturnType<typeof useInstalledExtras>): { lists: ExtensionLists; retry: () => void } {
  if (listing.state !== "ready") return { lists: listing, retry };
  const { skills, plugins, mcpServers } = listing.installed;
  return { lists: { state: "ready", data: { skills: skills.map(rowOf), plugins: plugins.map(rowOf), mcp: mcpServers.map(rowOf), agents: [] } }, retry };
}

/**
 * The Settings page's "Agent presets" section (docs/design/agent-presets.md): the repo's two defaults in plain words in
 * a bar over it; the presets of the repo on screen listed down its left, each with what it is for and what it loads,
 * agents' proposals first while there are any; the chosen preset on one page at its right (`PresetEditor`), or the
 * chosen proposal's card. "New preset…" opens one dialog for a blank preset and every template (`NewPresetDialog`).
 * A "full" section of the registry (`src/settings/sections.tsx`): under the page's head it lays out the whole right side
 * and scrolls its parts. `templates`: what the dialog offers, the registry's (`templates.ts`) unless a test gives its own.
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
  const proposals = useProposals(projectId);
  const [attempt, setAttempt] = useState(0);
  const [asked, setChosen] = useState<Chosen | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  // The New preset dialog: open or not, and what it opens on (the blank preset, or a template).
  const [dialog, setDialog] = useState<{ open: boolean; initial: string }>({ open: false, initial: BLANK });
  // The proposal the toast's Review asked for: its card brought into view once.
  const [proposalFocus, setProposalFocus] = useState<string | null>(null);
  // What the right side shows: what was chosen while it still exists, else the first preset (an answered proposal goes).
  const chosen: Chosen | null =
    asked?.kind === "proposal" && proposals.some((p) => p.id === asked.id)
      ? asked
      : asked?.kind === "preset" && presets.some((p) => p.id === asked.id)
        ? asked
        : presets[0]
          ? { kind: "preset", id: presets[0].id }
          : proposals[0]
            ? { kind: "proposal", id: proposals[0].id }
            : null;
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
      setDialog({ open: true, initial: BLANK });
    } else {
      setDialog({ open: true, initial: templates.some((x) => x.id === note.templateId) ? note.templateId : BLANK });
    }
  }, [intent, projectId, templates]);

  // A preset the dialog just made takes the keyboard: its name field when blank (to name it), its row from a template.
  // The dialog's own return to its opener is held off meanwhile.
  const [focusId, setFocusId] = useState<string | null>(null);
  const adding = useRef(false);
  const closeDialog = () => setDialog((d) => ({ ...d, open: false }));
  // The first preset is the list's own choice as soon as the store holds it: its editor waits until it is known as new,
  // or it would open without the keyboard in its name.
  const [makingFirst, setMakingFirst] = useState(false);
  const createBlank = async () => {
    adding.current = true;
    closeDialog();
    setMakingFirst(presets.length === 0);
    const made = await createBlankPreset(projectId);
    setMakingFirst(false);
    if (!made) {
      adding.current = false;
      return;
    }
    setChosen({ kind: "preset", id: made.id });
    setFreshId(made.id);
  };
  const addTemplate = async (from: AgentPresetTemplate) => {
    adding.current = true;
    closeDialog();
    const made = await presetsChange(() => createPresetFromTemplate(projectId, from));
    if (made) {
      setChosen({ kind: "preset", id: made.id });
      setFocusId(made.id);
    } else adding.current = false;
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
      <div className="p-4">
        <InlineProblem place="pane" title={t.readFailed} next={t.readNext} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      </div>
    );
  }
  if (status !== "ready") return <EmptyState grace>{t.reading}</EmptyState>;

  const newDialog = (
    <NewPresetDialog
      // Kept as one dialog when the page goes from empty to its list, with the first preset.
      key="new-preset"
      open={dialog.open}
      initial={dialog.initial}
      templates={templates}
      presets={presets}
      cwd={cwd}
      onCreateBlank={() => void createBlank()}
      onAdd={(from) => void addTemplate(from)}
      onClose={closeDialog}
      onCloseAutoFocus={(event) => {
        if (!adding.current) return;
        adding.current = false;
        event.preventDefault();
      }}
    />
  );

  // None yet, and nothing proposed: what is missing, what a preset is, and the two ways to make one, a blank one or a
  // template, both in the New preset dialog. No empty list beside a blank editor.
  if (presets.length === 0 && proposals.length === 0) {
    return (
      <>
        <EmptyPane
          data-presets-empty=""
          icon={SlidersHorizontal}
          title={t.empty}
          actions={
            <>
              <Button type="button" variant="outline" size="sm" data-empty-blank onClick={() => setDialog({ open: true, initial: BLANK })}>
                <Plus data-icon="inline-start" />
                {t.emptyBlank}
              </Button>
              {templates.length > 0 && (
                <Button type="button" variant="ghost" size="sm" data-browse-templates onClick={() => setDialog({ open: true, initial: templates[0].id })} className="text-dp-text-2 hover:text-dp-text">
                  <LayoutTemplate data-icon="inline-start" />
                  {t.gallery.browse}
                </Button>
              )}
            </>
          }
        >
          {t.emptyLine}
        </EmptyPane>
        {newDialog}
      </>
    );
  }

  // Grouped by the CLI they run on when the repo mixes them; one CLI, one plain list. The repo's own order within.
  const agents = PRESET_AGENTS.filter((agent) => presets.some((p) => p.agent === agent));
  const groups = agents.length > 1 ? agents.map((agent) => ({ label: AGENTS[agent].label, presets: presets.filter((p) => p.agent === agent) })) : [{ label: t.listGroups.presets, presets }];
  const headed = agents.length > 1 || proposals.length > 0;
  return (
    <>
      {/* The repo's two defaults, said in plain words, over the list and the page: set here and nowhere else. */}
      <DefaultPresetPickers inline projectId={projectId} className="shrink-0 border-b border-dp-line px-6 py-2" selectClassName="w-44" />
      {/* A size container: the list gives way on a narrow section (a 960 px window), so the page keeps its room beside it. */}
      <div className="@container flex min-h-0 flex-1">
        <div className="flex w-56 shrink-0 flex-col border-r border-dp-line @3xl:w-72">
          <div className="flex shrink-0 flex-col items-stretch p-2">
            <Button type="button" variant="outline" size="sm" data-new-preset onClick={() => setDialog({ open: true, initial: BLANK })} className="justify-start">
              <Plus data-icon="inline-start" />
              {t.newPresetOpen}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {proposals.length > 0 && (
              <section aria-label={t.listGroups.proposals}>
                <p className={LIST_GROUP_LABEL}>{t.listGroups.proposals}</p>
                <ul className="flex flex-col gap-0.5">
                  {proposals.map((p) => (
                    <li key={p.id}>
                      <ProposalRow proposal={p} chosen={chosen?.kind === "proposal" && chosen.id === p.id} onPick={() => setChosen({ kind: "proposal", id: p.id })} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {groups.map((group) => (
              <section key={group.label} aria-label={headed ? group.label : undefined} className="not-first:pt-2">
                {headed && <p className={LIST_GROUP_LABEL}>{group.label}</p>}
                <ul aria-label={t.list} className="flex flex-col gap-0.5">
                  {group.presets.map((p) => (
                    <li key={p.id}>
                      <PresetRow
                        preset={p}
                        chosen={chosen?.kind === "preset" && chosen.id === p.id}
                        isDefault={p.id === defaultId}
                        isSubagentDefault={p.id === subagentDefaultId}
                        onPick={() => setChosen({ kind: "preset", id: p.id })}
                        // The row takes the keyboard itself, once it is drawn: added from the dialog, it is drawn a render later.
                        focus={p.id === focusId}
                        onFocused={() => setFocusId(null)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
        {preset && !makingFirst ? (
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
          <div data-proposal-pane className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <div className="max-w-3xl">
              <ProposalCard key={proposal.id} proposal={proposal} focus={proposal.id === proposalFocus} onFocused={() => setProposalFocus(null)} />
            </div>
          </div>
        ) : (
          <EmptyState>{t.pickOne}</EmptyState>
        )}
      </div>
      {newDialog}
    </>
  );
}

/** The ink of a list row: the selection's tint when chosen, the hover's fill under the pointer, the keyboard's ring. */
const ROW =
  "flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset";
const ROW_CHOSEN = "bg-dp-accent-soft dp-on-soft hover:bg-dp-accent-soft";

/**
 * A preset in the list: its name, whole (it wraps, never cut); what it is for (its description, else its instructions'
 * first line), on two lines at most; then its model when it names one, what it loads, and its marks. Nothing is cut at
 * the edge, where "Router · 11 skills · 4 plugins · 1 MCP s…" lost what a row is for.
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
  const purpose = presetPurpose(preset);
  const facts = presetFacts(preset, t.counts, preset.model ? modelLabel(preset.model) : null);
  return (
    <button ref={row} type="button" data-preset={preset.id} data-chosen={chosen || undefined} aria-current={chosen} onClick={props.onPick} className={cn(ROW, chosen && ROW_CHOSEN)}>
      <span data-row-name className="text-(length:--text-ui) leading-5 break-words text-dp-text">
        {preset.name}
      </span>
      {purpose && (
        <span data-row-purpose className="line-clamp-2 text-xs leading-4 text-dp-text-2">
          {purpose}
        </span>
      )}
      {(facts || props.isDefault || props.isSubagentDefault) && (
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-4 text-dp-text-3">
          {facts && <span data-row-summary>{facts}</span>}
          <Marks isDefault={props.isDefault} isSubagentDefault={props.isSubagentDefault} />
        </span>
      )}
    </button>
  );
}

/** An agent's proposal in the list: the preset it names, and who proposes what. Its card shows on the right. */
function ProposalRow({ proposal, chosen, onPick }: { proposal: PresetProposal; chosen: boolean; onPick: () => void }) {
  const t = useMessages(agentPresetsMessages);
  return (
    <button type="button" data-proposal-item={proposal.id} data-chosen={chosen || undefined} aria-current={chosen} onClick={onPick} className={cn(ROW, chosen && ROW_CHOSEN)}>
      <span className="text-(length:--text-ui) leading-5 break-words text-dp-text">{proposal.presetName}</span>
      <span className="text-xs leading-4 text-dp-text-2">{proposal.kind === "create" ? t.proposedCreate(proposal.agentName) : t.proposedUpdate(proposal.agentName)}</span>
    </button>
  );
}
