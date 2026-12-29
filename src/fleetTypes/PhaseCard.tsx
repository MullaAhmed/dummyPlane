import { Checkbox } from "@/components/ui/checkbox";
import { FIELD_LABEL } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { QUIET_BOX } from "@/canvas/ExtensionList";
import { useMessages } from "@/i18n";
import { CommitField, Field, ListCard } from "./fields";
import { fleetTypesMessages } from "./messages";
import { moved, phaseRoles } from "./rosterEdit";
import { fleetTypeErrorText, saveFleetType } from "./save";
import type { FleetPhase, FleetType } from "./types";

const TITLE_REFUSALS = ["blankPhase", "phaseTwice"] as const;

/**
 * One phase of a fleet type, edited in the workflow's panel: its title, its goal, the roles that work in it (ticked
 * here unless the grid already shows them: `hideRoles`) and its gate, the question the user answers before it starts.
 * Each change is computed from the type as the store holds it now and saved at once.
 */
export function PhaseCard(props: {
  type: FleetType;
  phase: FleetPhase;
  index: number;
  save: (change: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => ReturnType<typeof saveFleetType>;
  /** Told once the phase moved or was removed: the workflow's panel follows it. */
  onMoved?: (by: -1 | 1) => void;
  onRemoved?: () => void;
  /** The lanes are ticked in the workflow's grid itself: the panel need not list them again. */
  hideRoles?: boolean;
}) {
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
      onMove={(by) => {
        void save((latest) => ({ phases: moved(latest.phases, index, by) }));
        props.onMoved?.(by);
      }}
      onRemove={() => {
        void save((latest) => ({ phases: latest.phases.filter((_, at) => at !== index) }));
        props.onRemoved?.();
      }}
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
      {!props.hideRoles && (
      <fieldset data-phase-roles="" className="flex min-w-0 flex-col gap-1">
        <legend className={cn(FIELD_LABEL, "mb-1")}>{t.roles}</legend>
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
      )}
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
