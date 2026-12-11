import { Plus } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { QUIET_BOX } from "@/canvas/ExtensionList";
import { useMessages } from "@/i18n";
import { CommitField, Field, ListCard } from "./fields";
import { fleetTypesMessages } from "./messages";
import { addedPhase, moved, phaseRoles } from "./rosterEdit";
import { fleetTypeErrorText, saveFleetType } from "./save";
import type { FleetPhase, FleetType } from "./types";

const TITLE_REFUSALS = ["blankPhase", "phaseTwice"] as const;

/**
 * A type's flow: one card per phase, in order. A phase has a title, a goal, the roles of the roster that work in it
 * (ticked from the roster, so it cannot name one the roster lacks) and a gate: the question the user answers before it
 * starts. Each change is computed from the type as the store holds it now and saved at once.
 */
export function PhasesTab({ projectId, type }: { projectId: string; type: FleetType }) {
  const t = useMessages(fleetTypesMessages).phases;
  const save = (change: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => saveFleetType(projectId, type.id, change, inline);
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.hint}</p>
      {type.phases.length === 0 ? (
        <div data-phases-empty>
          <EmptyState place="list">{t.none}</EmptyState>
        </div>
      ) : (
        <ol aria-label={t.list} className="flex flex-col gap-3">
          {type.phases.map((phase, index) => (
            <li key={phase.title}>
              <PhaseCard type={type} phase={phase} index={index} save={save} />
            </li>
          ))}
        </ol>
      )}
      <div>
        <Button type="button" variant="outline" size="sm" data-add-phase onClick={() => void save((latest) => ({ phases: addedPhase(latest, t.newTitle) }))}>
          <Plus data-icon="inline-start" />
          {t.add}
        </Button>
      </div>
    </div>
  );
}

function PhaseCard(props: { type: FleetType; phase: FleetPhase; index: number; save: (change: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => ReturnType<typeof saveFleetType> }) {
  const { type, phase, index, save } = props;
  const t = useMessages(fleetTypesMessages).phases;
  const change = (patch: Partial<FleetPhase>, inline?: Parameters<typeof saveFleetType>[3]) =>
    save((latest) => ({ phases: latest.phases.map((p, at) => (at === index ? { ...p, ...patch } : p)) }), inline);
  return (
    <ListCard
      data-phase={phase.title}
      label={t.phase(phase.title)}
      // Titled as a role's card is by its name: the two tabs' cards are one card (DS-04).
      title={phase.title}
      index={index}
      count={type.phases.length}
      moveUp={t.moveUp(phase.title)}
      moveDown={t.moveDown(phase.title)}
      remove={t.remove(phase.title)}
      onMove={(by) => void save((latest) => ({ phases: moved(latest.phases, index, by) }))}
      onRemove={() => void save((latest) => ({ phases: latest.phases.filter((_, at) => at !== index) }))}
      head={
        <Field label={t.title} data-phase-title="">
          {({ id, describedBy }) => (
            <CommitField
              id={id}
              describedBy={describedBy}
              value={phase.title}
              onCommit={async (title) => {
                const refused = await change({ title }, TITLE_REFUSALS);
                return refused ? fleetTypeErrorText(refused) : null;
              }}
            />
          )}
        </Field>
      }
    >
      <Field label={t.goal} hint={t.goalHint}>
        {({ id, describedBy }) => <CommitField multiline id={id} describedBy={describedBy} value={phase.goal} onCommit={(goal) => void change({ goal })} />}
      </Field>
      <fieldset data-phase-roles="" className="flex min-w-0 flex-col gap-1">
        <legend className="dp-label mb-1">{t.roles}</legend>
        {type.roles.length === 0 ? (
          <p className="text-xs text-dp-text-2">{t.rolesNone}</p>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {type.roles.map((role) => (
              <RoleBox
                key={role.name}
                name={role.name}
                checked={phase.roles.includes(role.name)}
                onChange={(on) => void save((latest) => ({ phases: latest.phases.map((p, at) => (at === index ? { ...p, roles: phaseRoles(latest.roles, p, role.name, on) } : p)) }))}
              />
            ))}
          </div>
        )}
      </fieldset>
      <Field label={t.gate} hint={t.gateHint}>
        {({ id, describedBy }) => <CommitField id={id} describedBy={describedBy} placeholder={t.gatePlaceholder} value={phase.gate} onCommit={(gate) => void change({ gate })} />}
      </Field>
    </ListCard>
  );
}

/** One role of the roster, ticked or not for a phase: the row is the box's label, as the settings' toggles are. */
function RoleBox({ name, checked, onChange }: { name: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label data-role-box={name} className="group/row flex min-h-8 cursor-pointer items-center gap-2 rounded-md py-1 text-(length:--text-ui) text-dp-text">
      <Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} className={QUIET_BOX} />
      {name}
    </label>
  );
}
