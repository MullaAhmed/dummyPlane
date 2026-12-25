import { useEffect, useState } from "react";
import { FolderOpen, Plus } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "zustand";
import { MARK } from "@/agentPresets/Marks";
import { agentPresetsStore, useAgentPresets } from "@/agentPresets/store";
import type { AgentPreset } from "@/agentPresets/types";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { PanelTabsContent } from "@/components/PanelTabs";
import { EmptyPane, ListRow, SECTION_TAB_PANEL, SectionTabs, SIDE_LIST } from "@/settings/parts";
import { closeSettings } from "@/settings/settingsStore";
import { FleetAgentRow } from "@/settings/sections/FleetAgentRow";
import { useProjects } from "@/store/projects";
import { FleetTemplateGallery } from "./FleetTemplateGallery";
import { FleetTypeEditor } from "./FleetTypeEditor";
import { fleetTypesIntentStore, takeFleetTypesIntent } from "./fleetTypesIntentStore";
import { createFromTemplate } from "./fromTemplate";
import { fleetTypesMessages } from "./messages";
import { freeTypeName } from "./rosterEdit";
import { fleetTypesChange } from "./save";
import { fleetTypesStore, useFleetTypes } from "./store";
import { FLEET_TYPE_TEMPLATES } from "./templates";
import type { FleetType, FleetTypeTemplate } from "./types";

const NO_TYPES: readonly FleetType[] = [];
type SectionTab = "types" | "templates";
const NO_PRESETS: readonly AgentPreset[] = [];
/** The list's first row, Generic: today's Fleet, which is no stored type. */
const GENERIC_ROW = "generic";

/**
 * The Settings page's "Fleets" section (docs/design/fleets.md): the repo's fleet types, listed down its left like the
 * agent presets (Generic first, read-only: it is today's Fleet), the chosen one edited on its right in tabs. A "full"
 * section of the registry (`src/settings/sections.tsx`): under the page's head, which names it, it lays out the whole
 * right side and scrolls its parts. `templates`: what "New from template" offers, the registry's unless a test gives its own.
 */
export default function FleetTypesSection({ templates = FLEET_TYPE_TEMPLATES }: { templates?: readonly FleetTypeTemplate[] }) {
  const t = useMessages(fleetTypesMessages);
  const projectId = useProjects((s) => s.activeId);
  return (
    <div data-fleet-types className="flex min-h-0 flex-1 flex-col">
      {projectId ? (
        <ProjectFleetTypes key={projectId} projectId={projectId} templates={templates} />
      ) : (
        <>
          {/* The CLI every Fleet runs on is the app's, not a repo's: in reach with no project open too, where the tabs would be. */}
          <div className="flex shrink-0 justify-end border-b border-dp-line px-6 py-1.5">
            <FleetAgentRow inline />
          </div>
          {/* Fleet types are a repo's: with none open, say so and lead to the projects, which stand under this page. */}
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
        </>
      )}
    </div>
  );
}

function ProjectFleetTypes({ projectId, templates }: { projectId: string; templates: readonly FleetTypeTemplate[] }) {
  const t = useMessages(fleetTypesMessages);
  const status = useFleetTypes((s) => s.status[projectId]);
  const types = useFleetTypes((s) => s.byProject[projectId]?.types ?? NO_TYPES);
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets ?? NO_PRESETS);
  const presetsReady = useAgentPresets((s) => s.status[projectId] === "ready");
  const [attempt, setAttempt] = useState(0);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [tab, setTab] = useState<SectionTab>("types");
  // Generic only when asked for, or when the repo has no type of its own; else the first type.
  const chosen = chosenId === GENERIC_ROW ? undefined : (types.find((type) => type.id === chosenId) ?? types[0]);

  useEffect(() => {
    void fleetTypesStore.getState().load(projectId);
    // A role names its preset by id: the presets are read to name it, and to tell a deleted one.
    void agentPresetsStore.getState().load(projectId);
  }, [projectId, attempt]);

  // A type another part of the app asked to show (an accepted suggestion's, `./fleetTypesIntentStore`), read once.
  const intent = useStore(fleetTypesIntentStore, (s) => s.intent);
  useEffect(() => {
    if (!intent) return;
    const note = takeFleetTypesIntent();
    if (!note || note.projectId !== projectId) return;
    setTab("types");
    setChosenId(note.typeId);
  }, [intent, projectId]);

  const create = async () => {
    const type = await fleetTypesChange(() => fleetTypesStore.getState().create(projectId, { name: freeTypeName(t.newName, fleetTypesStore.getState().list(projectId)) }));
    if (!type) return;
    setChosenId(type.id);
    setFreshId(type.id);
  };
  const addTemplate = async (from: FleetTypeTemplate) => {
    const made = await fleetTypesChange(() => createFromTemplate(projectId, from));
    if (!made) return;
    // Added from the Templates tab: it is one of the repo's types now, shown among them, chosen.
    setTab("types");
    setChosenId(made.type.id);
    // The presets it made are the repo's from now on, and the user did not ask for them one by one: say so.
    if (made.createdPresets.length > 0) toast.success(t.added.withPresets(made.type.name, made.createdPresets.length));
  };
  const duplicate = async (type: FleetType) => {
    const copy = await fleetTypesChange(() => fleetTypesStore.getState().duplicate(projectId, type.id));
    if (copy) setChosenId(copy.id);
  };
  const remove = async (type: FleetType) => {
    const yes = await confirmAction({ title: t.deleteTitle(type.name), description: t.deleteBody, confirm: t.deleteConfirm, cancel: t.cancel, destructive: true });
    if (!yes) return;
    // The neighbour takes its place in the editor: the next one, else the one before, else Generic.
    const list = fleetTypesStore.getState().list(projectId);
    const at = list.findIndex((candidate) => candidate.id === type.id);
    const next = list[at + 1] ?? list[at - 1];
    const gone = await fleetTypesChange(() => fleetTypesStore.getState().remove(projectId, type.id).then(() => true));
    setChosenId(next?.id ?? GENERIC_ROW);
    if (!gone) return;
    const undo = async () => {
      const back = await fleetTypesChange(() => fleetTypesStore.getState().restore(projectId, type, at).then(() => true));
      if (back) setChosenId(type.id);
    };
    toast.success(t.deleted(type.name), { action: { label: t.undo, onClick: () => void undo() } });
  };

  if (status === "error") {
    return (
      <div className="p-4">
        <InlineProblem place="pane" title={t.readFailed} next={t.readNext} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      </div>
    );
  }
  if (status !== "ready") return <EmptyState grace>{t.reading}</EmptyState>;

  return (
    <SectionTabs
      value={tab}
      onValueChange={setTab}
      tabs={[
        { value: "types", label: t.sectionTabs.types, count: types.length },
        // With no template there is no tab: nothing to offer, and no empty one that leads nowhere.
        ...(templates.length > 0 ? [{ value: "templates" as const, label: t.sectionTabs.templates, count: templates.length }] : []),
      ]}
      // The CLI every Fleet runs on, in the tabs' row: at the top of the section, in reach from every tab.
      aside={<FleetAgentRow inline />}
    >
      <PanelTabsContent value="types" className={SECTION_TAB_PANEL}>
    {/* A size container: the list gives way on a narrow section (a 960 px window, 176 px for it), so the editor's four
        tabs, which must fit (PanelTabsList's line look never scrolls), keep their room beside it. */}
    <div className="@container flex min-h-0 flex-1">
      <div className={SIDE_LIST}>
        {/* A blank one from here; one from a template in the Templates tab, where each can be read first. */}
        <div className="flex shrink-0 flex-col items-stretch p-2">
          <Button type="button" variant="outline" size="sm" data-new-fleet-type onClick={() => void create()} className="justify-start">
            <Plus data-icon="inline-start" />
            {t.newType}
          </Button>
        </div>
        <ul aria-label={t.list} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <li>
            <TypeRow id={GENERIC_ROW} name={t.generic.name} summary={t.generic.description} mark={t.generic.builtIn} chosen={chosen === undefined} onPick={() => setChosenId(GENERIC_ROW)} />
          </li>
          {types.map((type) => (
            <li key={type.id}>
              <TypeRow
                id={type.id}
                name={type.name}
                summary={type.roles.length + type.phases.length === 0 ? t.emptyType : [t.counts.roles(type.roles.length), t.counts.phases(type.phases.length)].join(" · ")}
                chosen={type.id === chosen?.id}
                onPick={() => setChosenId(type.id)}
              />
            </li>
          ))}
        </ul>
      </div>
      {chosen ? (
        <FleetTypeEditor
          key={chosen.id}
          projectId={projectId}
          type={chosen}
          presets={presets}
          presetsReady={presetsReady}
          fresh={chosen.id === freshId}
          onFreshDone={() => setFreshId(null)}
          onDuplicate={() => void duplicate(chosen)}
          onDelete={() => void remove(chosen)}
        />
      ) : (
        <GenericPane hasTypes={types.length > 0} onNew={() => void create()} onBrowse={templates.length > 0 ? () => setTab("templates") : undefined} />
      )}
    </div>
      </PanelTabsContent>
      <PanelTabsContent value="templates" className={SECTION_TAB_PANEL}>
        <FleetTemplateGallery templates={templates} types={types} onPick={(from) => void addTemplate(from)} />
      </PanelTabsContent>
    </SectionTabs>
  );
}

/** A type in the list: its name (and a mark beside it), then what it holds in a quiet line. The page's list row (`ListRow`, `src/settings/parts.tsx`). */
function TypeRow(props: { id: string; name: string; summary: string; mark?: string; chosen: boolean; onPick: () => void }) {
  return (
    <ListRow
      data-fleet-type={props.id}
      aria-current={props.chosen}
      chosen={props.chosen}
      onClick={props.onPick}
      name={props.name}
      nameAside={
        props.mark && (
          <span data-mark="built-in" className={cn("shrink-0", MARK)}>
            {props.mark}
          </span>
        )
      }
      summary={props.summary}
    />
  );
}

/** Generic, shown where an editor would be: it is today's Fleet, built in, and has nothing to edit. */
function GenericPane({ hasTypes, onNew, onBrowse }: { hasTypes: boolean; onNew: () => void; onBrowse?: () => void }) {
  const t = useMessages(fleetTypesMessages);
  return (
    <section aria-label={t.generic.name} data-fleet-type-generic className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-6 py-4">
      <h4 className="text-sm font-medium text-dp-text">{t.generic.name}</h4>
      <p className="max-w-2xl text-(length:--text-ui) text-pretty text-dp-text">{t.generic.description}</p>
      <p className="max-w-2xl text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.generic.readOnly}</p>
      {/* How it runs, in four steps: the picture a user with no type has of what a Fleet is. */}
      <ol aria-label={t.generic.flowLabel} data-generic-flow className="mt-1 grid max-w-4xl grid-cols-1 gap-2 @2xl:grid-cols-2 @5xl:grid-cols-4">
        {t.generic.flow.map((step, index) => (
          <li key={step.title} className="flex flex-col gap-1 rounded-lg border border-dp-line p-3">
            <span className="flex items-center gap-2 text-(length:--text-ui) font-medium text-dp-text">
              <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-dp-accent-soft text-xs tabular-nums text-dp-accent-ink">
                {index + 1}
              </span>
              {step.title}
            </span>
            <span className="text-xs leading-5 text-pretty text-dp-text-2">{step.body}</span>
          </li>
        ))}
      </ol>
      <p className="max-w-2xl text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.generic.typesAdd}</p>
      {/* A repo with no type of its own: say so in the reading size, with the two ways to make the first one under it. */}
      {!hasTypes && (
        <div data-fleet-types-empty className="mt-2 flex max-w-2xl flex-col gap-3 rounded-lg border border-dp-line p-3">
          <p className="text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.empty}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onNew}>
              <Plus data-icon="inline-start" />
              {t.newType}
            </Button>
            {onBrowse && (
              <Button type="button" variant="ghost" size="sm" data-browse-templates onClick={onBrowse} className="text-dp-text-2 hover:text-dp-text">
                {t.gallery.browse}
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
