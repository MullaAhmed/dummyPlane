import { useEffect, useState } from "react";
import { FolderOpen, Network, Plus } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "zustand";
import { agentPresetsStore, useAgentPresets } from "@/agentPresets/store";
import type { AgentPreset } from "@/agentPresets/types";
import { confirmAction } from "@/components/confirm";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Tag } from "@/components/Tag";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { KIT_COLUMN, KIT_DETAIL, KIT_FOOT, KIT_PAGE, KIT_SCROLL, KitGroup, KitHead, KitSide, useKitSearch } from "@/libraryPage/kitParts";
import { closeLibrary } from "@/libraryPage/libraryPageStore";
import { libraryPageMessages } from "@/libraryPage/messages";
import { cn } from "@/lib/utils";
import { DetailPart, EmptyPane, ListRow, PROSE, SectionActions, SETTING_HINT } from "@/settings/parts";
import { useProjects } from "@/store/projects";
import { FleetTemplatePage } from "./FleetTemplatePage";
import { FleetTypeEditor } from "./FleetTypeEditor";
import { fleetTypesIntentStore, takeFleetTypesIntent } from "./fleetTypesIntentStore";
import { createFromTemplate } from "./fromTemplate";
import { fleetTypesMessages } from "./messages";
import { freeTypeName } from "./rosterEdit";
import { fleetTypesChange } from "./save";
import { StartFleetButton } from "./StartFleetButton";
import { fleetTypesStore, useFleetTypes } from "./store";
import { FLEET_TYPE_TEMPLATES } from "./templates";
import type { FleetType, FleetTypeTemplate } from "./types";

const NO_TYPES: readonly FleetType[] = [];
type Scope = "all" | "project" | "templates";
const templateRow = (id: string) => `template:${id}`;
const NO_PRESETS: readonly AgentPreset[] = [];
/** The list's first row, Generic: today's Fleet, which is no stored type. */
const GENERIC_ROW = "generic";

/**
 * The Library's "Fleet types" (docs/design/fleets.md), laid out as the presets are (`libraryPage/kitParts.tsx`): the
 * repo's types, Generic (today's Fleet, nothing to edit) and the templates in one list; the chosen one on one page at the
 * right. `templates`: the registry's unless a test gives its own.
 */
export default function FleetTypesSection({ templates = FLEET_TYPE_TEMPLATES }: { templates?: readonly FleetTypeTemplate[] }) {
  const t = useMessages(fleetTypesMessages);
  const projectId = useProjects((s) => s.activeId);
  return (
    <div data-fleet-types className="flex min-h-0 flex-1 flex-col">
      {projectId ? (
        <ProjectFleetTypes key={projectId} projectId={projectId} templates={templates} />
      ) : (
        // Fleet types are a repo's: with none open, say so and lead to the projects, which stand under this page.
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

function ProjectFleetTypes({ projectId, templates }: { projectId: string; templates: readonly FleetTypeTemplate[] }) {
  const t = useMessages(fleetTypesMessages);
  const status = useFleetTypes((s) => s.status[projectId]);
  const types = useFleetTypes((s) => s.byProject[projectId]?.types ?? NO_TYPES);
  const presets = useAgentPresets((s) => s.byProject[projectId]?.presets ?? NO_PRESETS);
  const presetsReady = useAgentPresets((s) => s.status[projectId] === "ready");
  const [attempt, setAttempt] = useState(0);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const l = useMessages(libraryPageMessages);
  const search = useKitSearch<Scope>("all");
  // Generic only when asked for, or when the repo has no type of its own; else the first type.
  const template = templates.find((x) => templateRow(x.id) === chosenId);
  const chosen = chosenId === GENERIC_ROW || template ? undefined : (types.find((type) => type.id === chosenId) ?? types[0]);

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
    setChosenId(note.typeId);
  }, [intent, projectId]);

  const create = async () => {
    const type = await fleetTypesChange(() => fleetTypesStore.getState().create(projectId, { name: freeTypeName(t.newName, fleetTypesStore.getState().list(projectId)) }));
    if (!type) return;
    search.reset();
    setChosenId(type.id);
    setFreshId(type.id);
  };
  const addTemplate = async (from: FleetTypeTemplate) => {
    const made = await fleetTypesChange(() => createFromTemplate(projectId, from));
    if (!made) return;
    // One of the repo's types now, shown among them, chosen.
    search.reset();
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
      <div className="p-6">
        <InlineProblem place="pane" title={t.readFailed} next={t.readNext} action={{ label: t.retry, onClick: () => setAttempt((n) => n + 1) }} />
      </div>
    );
  }
  if (status !== "ready") return <EmptyState grace>{t.reading}</EmptyState>;

  const summary = (roles: number, phases: number) => (roles + phases === 0 ? t.emptyType : [t.counts.roles(roles), t.counts.phases(phases)].join(" · "));
  const { matches } = search;
  const shownTypes = search.scope === "templates" ? [] : types.filter((type) => matches(type.name, type.description));
  const generic = search.scope !== "templates" && matches(t.generic.name, t.generic.description) ? [t.generic] : [];
  const shownTemplates = search.scope === "project" ? [] : templates.filter((x) => matches(x.type.name, x.description()));
  return (
    <>
      <SectionActions>
        <Button type="button" size="sm" data-new-fleet-type onClick={() => void create()}>
          <Plus data-icon="inline-start" />
          {t.newType}
        </Button>
      </SectionActions>
      <div className={KIT_PAGE}>
        <KitSide
          label={t.list}
          searchLabel={l.search.fleets}
          search={search}
          scopes={[
            { value: "all", label: l.all },
            { value: "project", label: l.inProject },
            // With no template there is no such filter: nothing to offer.
            ...(templates.length > 0 ? [{ value: "templates" as const, label: l.templates }] : []),
          ]}
          nothing={shownTypes.length + generic.length + shownTemplates.length === 0}
        >
          <KitGroup
            id="project"
            label={l.inProject}
            items={shownTypes}
            none={types.length === 0 && search.scope !== "templates" && !search.query.trim() ? l.noneYet : undefined}
            row={(type) => (
              <li key={type.id}>
                <TypeRow id={type.id} name={type.name} summary={type.description.trim() || summary(type.roles.length, type.phases.length)} chosen={type.id === chosen?.id} onPick={() => setChosenId(type.id)} />
              </li>
            )}
          />
          <KitGroup
            id="built-in"
            label={t.generic.builtIn}
            items={generic}
            row={(g) => (
              <li key={GENERIC_ROW}>
                <TypeRow id={GENERIC_ROW} name={g.name} summary={g.description} chosen={chosen === undefined && !template} onPick={() => setChosenId(GENERIC_ROW)} />
              </li>
            )}
          />
          <KitGroup
            id="templates"
            label={l.templates}
            items={shownTemplates}
            row={(x) => (
              <li key={x.id}>
                <ListRow data-template={x.id} aria-current={template?.id === x.id} chosen={template?.id === x.id} name={x.type.name} summary={x.description()} onClick={() => setChosenId(templateRow(x.id))} />
              </li>
            )}
          />
        </KitSide>
        {template ? (
          <FleetTemplatePage key={template.id} template={template} types={types} onAdd={() => void addTemplate(template)} />
        ) : chosen ? (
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
          <GenericPane hasTypes={types.length > 0} onNew={() => void create()} onBrowse={templates.length > 0 ? () => setChosenId(templateRow(templates[0].id)) : undefined} />
        )}
      </div>
    </>
  );
}

/** A type in the list: its name, then what it is for, else what it holds. */
function TypeRow(props: { id: string; name: string; summary: string; chosen: boolean; onPick: () => void }) {
  return <ListRow data-fleet-type={props.id} aria-current={props.chosen} chosen={props.chosen} onClick={props.onPick} name={props.name} summary={props.summary} />;
}

/** Generic, shown where an editor would be: it is today's Fleet, built in, and has nothing to edit. */
function GenericPane({ hasTypes, onNew, onBrowse }: { hasTypes: boolean; onNew: () => void; onBrowse?: () => void }) {
  const t = useMessages(fleetTypesMessages);
  return (
    <section aria-label={t.generic.name} data-fleet-type-generic className={KIT_DETAIL}>
      <div className={KIT_SCROLL}>
        <div className={KIT_COLUMN}>
          <KitHead icon={Network} name={t.generic.name} tags={<Tag data-mark="built-in">{t.generic.builtIn}</Tag>} line={t.generic.description} actions={<StartFleetButton name={t.generic.name} />} />
          {/* How it runs, in four steps: the picture a user with no type has of what a Fleet is. */}
          <DetailPart heading="h4" label={t.generic.flowLabel}>
            <ol aria-label={t.generic.flowLabel} data-generic-flow className="flex flex-col gap-4">
              {t.generic.flow.map((step, index) => (
                <li key={step.title} className="flex gap-3">
                  <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-dp-accent-soft text-xs text-dp-accent-ink tabular-nums">
                    {index + 1}
                  </span>
                  <span className={cn("flex flex-col text-(length:--text-ui) leading-5", PROSE)}>
                    <span className="font-medium text-dp-text">{step.title}</span>
                    <span className="text-pretty text-dp-text-2">{step.body}</span>
                  </span>
                </li>
              ))}
            </ol>
          </DetailPart>
          <DetailPart heading="h4" label={t.generic.yours}>
            <p className={cn(SETTING_HINT, PROSE)}>{t.generic.typesAdd}</p>
            {/* A repo with no type of its own: the two ways to make the first one. */}
            {!hasTypes && (
              <div data-fleet-types-empty className="flex flex-wrap items-center gap-2 pt-1">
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
            )}
          </DetailPart>
        </div>
      </div>
      <p className={cn(KIT_FOOT, SETTING_HINT)}>{t.generic.readOnly}</p>
    </section>
  );
}
