import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { MARK } from "@/agentPresets/Marks";
import { agentPresetsStore, useAgentPresets } from "@/agentPresets/store";
import type { AgentPreset } from "@/agentPresets/types";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { settingsMessages } from "@/settings/messages";
import { SectionTitle } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { FleetTemplateMenu } from "./FleetTemplateMenu";
import { FleetTypeEditor } from "./FleetTypeEditor";
import { createFromTemplate } from "./fromTemplate";
import { fleetTypesMessages } from "./messages";
import { freeTypeName } from "./rosterEdit";
import { fleetTypesChange } from "./save";
import { fleetTypesStore, useFleetTypes } from "./store";
import { FLEET_TYPE_TEMPLATES } from "./templates";
import type { FleetType, FleetTypeTemplate } from "./types";

const NO_TYPES: readonly FleetType[] = [];
const NO_PRESETS: readonly AgentPreset[] = [];
/** The list's first row, Generic: today's Fleet, which is no stored type. */
const GENERIC_ROW = "generic";

/**
 * The Settings page's "Fleets" section (docs/design/fleets.md): the repo's fleet types, listed down its left like the
 * agent presets (Generic first, read-only: it is today's Fleet), the chosen one edited on its right in tabs. A "full"
 * section of the registry (`src/settings/sections.tsx`): it lays out the whole right side, names itself, and scrolls its
 * parts. `templates`: what "New from template" offers, the registry's unless a test gives its own.
 */
export default function FleetTypesSection({ templates = FLEET_TYPE_TEMPLATES }: { templates?: readonly FleetTypeTemplate[] }) {
  const t = useMessages(fleetTypesMessages);
  const label = useMessages(settingsMessages).sections.fleets;
  const projectId = useProjects((s) => s.activeId);
  return (
    <div data-fleet-types className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-6 pt-5 pb-4">
        <SectionTitle>{label}</SectionTitle>
        <p className="mt-1 max-w-2xl text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.what}</p>
      </div>
      {projectId ? <ProjectFleetTypes key={projectId} projectId={projectId} templates={templates} /> : <EmptyState>{t.noProject}</EmptyState>}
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
  // Generic only when asked for, or when the repo has no type of its own; else the first type.
  const chosen = chosenId === GENERIC_ROW ? undefined : (types.find((type) => type.id === chosenId) ?? types[0]);

  useEffect(() => {
    void fleetTypesStore.getState().load(projectId);
    // A role names its preset by id: the presets are read to name it, and to tell a deleted one.
    void agentPresetsStore.getState().load(projectId);
  }, [projectId, attempt]);

  const create = async () => {
    const type = await fleetTypesChange(() => fleetTypesStore.getState().create(projectId, { name: freeTypeName(t.newName, fleetTypesStore.getState().list(projectId)) }));
    if (!type) return;
    setChosenId(type.id);
    setFreshId(type.id);
  };
  const addTemplate = async (from: FleetTypeTemplate) => {
    const made = await fleetTypesChange(() => createFromTemplate(projectId, from));
    if (!made) return;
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
    await fleetTypesChange(() => fleetTypesStore.getState().remove(projectId, type.id));
    setChosenId(next?.id ?? GENERIC_ROW);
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
    // A size container: the list gives way on a narrow section (a 960 px window, 176 px for it), so the editor's four
    // tabs, which must fit (PanelTabsList's line look never scrolls), keep their room beside it.
    <div className="@container flex min-h-0 flex-1 border-t border-dp-line">
      <div className="flex w-44 shrink-0 flex-col border-r border-dp-line @3xl:w-64">
        {/* The two ways to make one, stacked as wide as the list: side by side they wrap in its 256 px anyway. */}
        <div className="flex shrink-0 flex-col items-stretch gap-1 p-2">
          <Button type="button" variant="outline" size="sm" data-new-fleet-type onClick={() => void create()} className="justify-start">
            <Plus data-icon="inline-start" />
            {t.newType}
          </Button>
          <FleetTemplateMenu templates={templates} onPick={(from) => void addTemplate(from)} className="justify-start" />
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
        <GenericPane hasTypes={types.length > 0} />
      )}
    </div>
  );
}

/**
 * A type in the list: its name (and a mark), then what it holds in a quiet line. A row of the list, not a control: the
 * chosen one wears the selection's tint, and the fill snaps under the pointer (docs/design-system.md, Motion).
 */
function TypeRow(props: { id: string; name: string; summary: string; mark?: string; chosen: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      data-fleet-type={props.id}
      aria-current={props.chosen}
      onClick={props.onPick}
      className={cn(
        "block w-full rounded-md px-2 py-1.5 text-left hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset",
        props.chosen && "bg-dp-accent-soft hover:bg-dp-accent-soft dp-on-soft",
      )}
    >
      <span className="flex items-center gap-2">
        {/* Cut to its width, its whole name in a native title (docs/design-system.md, Interaction: Hints). */}
        <span title={props.name} className="min-w-0 flex-1 truncate text-(length:--text-ui) leading-5 text-dp-text">
          {props.name}
        </span>
        {props.mark && (
          <span data-mark="built-in" className={cn("shrink-0", MARK)}>
            {props.mark}
          </span>
        )}
      </span>
      <span title={props.summary} className="block truncate text-xs text-dp-text-3">
        {props.summary}
      </span>
    </button>
  );
}

/** Generic, shown where an editor would be: it is today's Fleet, built in, and has nothing to edit. */
function GenericPane({ hasTypes }: { hasTypes: boolean }) {
  const t = useMessages(fleetTypesMessages);
  return (
    <section aria-label={t.generic.name} data-fleet-type-generic className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-6 py-4">
      <h4 className="text-sm font-medium text-dp-text">{t.generic.name}</h4>
      <p className="max-w-2xl text-(length:--text-ui) text-pretty text-dp-text">{t.generic.description}</p>
      <p className="max-w-2xl text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.generic.readOnly}</p>
      {!hasTypes && <p className="max-w-2xl text-xs text-pretty text-dp-text-2">{t.empty}</p>}
    </section>
  );
}
