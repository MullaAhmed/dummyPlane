import { Plus } from "lucide-react";
import { Choice } from "@/agentPresets/PresetEditor";
import type { AgentPreset } from "@/agentPresets/types";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { LEVELS, readLevel, type Level } from "@/mission/router";
import { CommitField, Field, ListCard } from "./fields";
import { fleetTypesMessages } from "./messages";
import { addedRole, changeRole, moved, removeRole } from "./rosterEdit";
import { fleetTypeErrorText, saveFleetType } from "./save";
import type { FleetRole, FleetType } from "./types";

/** Radix's Select holds no empty value: the choice of none (the Fleet's own kit, the plan's level). */
const NONE = "none";
const LEVEL_KEYS = Object.keys(LEVELS) as Level[];
/** What of a role's name a refusal is said in place for. */
const NAME_REFUSALS = ["blankRole", "roleTooLong", "roleTwice"] as const;

/**
 * A type's roster: one card per role, in order (the order of the plan's `role` list). Each change is computed from the
 * type as the store holds it now and saved at once; a role renamed is renamed in the phases that name it, a role
 * removed leaves them.
 */
export function RosterTab(props: { projectId: string; type: FleetType; presets: readonly AgentPreset[]; presetsReady: boolean }) {
  const { projectId, type } = props;
  const t = useMessages(fleetTypesMessages).roster;
  const save = (change: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => saveFleetType(projectId, type.id, change, inline);
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.hint}</p>
      {type.roles.length === 0 ? (
        <div data-roster-empty>
          <EmptyState place="list">{t.none}</EmptyState>
        </div>
      ) : (
        <ul aria-label={t.list} className="flex flex-col gap-3">
          {type.roles.map((role, index) => (
            <li key={role.name}>
              <RoleCard {...props} role={role} index={index} count={type.roles.length} save={save} />
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button type="button" variant="outline" size="sm" data-add-role onClick={() => void save((latest) => ({ roles: addedRole(latest, t.newName) }))}>
          <Plus data-icon="inline-start" />
          {t.add}
        </Button>
      </div>
    </div>
  );
}

function RoleCard(props: {
  projectId: string;
  type: FleetType;
  role: FleetRole;
  index: number;
  count: number;
  presets: readonly AgentPreset[];
  presetsReady: boolean;
  save: (change: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => ReturnType<typeof saveFleetType>;
}) {
  const { role, index, save } = props;
  const t = useMessages(fleetTypesMessages);
  const r = t.roster;
  const change = (patch: Partial<FleetRole>, inline?: Parameters<typeof saveFleetType>[3]) => save((latest) => changeRole(latest, index, patch), inline);

  // The repo's presets, then the one this role names when the repo no longer has it ("Preset deleted"), or has not been read.
  const known = props.presets.some((preset) => preset.id === role.presetId);
  const presetOptions = [
    { value: NONE, label: r.presetNone },
    // A team's agents take Claude's presets (the other CLIs' reach a terminal through the Presets panel and the launch menu).
    ...props.presets.filter((preset) => preset.agent === "claude" || preset.id === role.presetId).map((preset) => ({ value: preset.id, label: preset.name })),
    ...(role.presetId && !known ? [{ value: role.presetId, label: props.presetsReady ? r.presetDeleted : r.presetReading }] : []),
  ];

  return (
    <ListCard
      data-role={role.name}
      label={r.role(role.name)}
      title={role.name}
      index={index}
      count={props.count}
      moveUp={r.moveUp(role.name)}
      moveDown={r.moveDown(role.name)}
      remove={r.remove(role.name)}
      onMove={(by) => void save((latest) => ({ roles: moved(latest.roles, index, by) }))}
      onRemove={() => void save((latest) => removeRole(latest, index))}
      head={
        <Field label={r.name} data-role-name="">
          {({ id, describedBy }) => (
            <CommitField
              id={id}
              describedBy={describedBy}
              placeholder={r.namePlaceholder}
              value={role.name}
              onCommit={async (name) => {
                const refused = await change({ name }, NAME_REFUSALS);
                return refused ? fleetTypeErrorText(refused) : null;
              }}
            />
          )}
        </Field>
      }
    >
      <Field label={r.description}>
        {({ id, describedBy }) => <CommitField multiline id={id} describedBy={describedBy} value={role.description} onCommit={(description) => void change({ description })} />}
      </Field>
      <div className="grid grid-cols-1 gap-3 @xl/editor:grid-cols-2">
        <Field label={r.preset} data-role-preset="">
          {({ id, describedBy }) => (
            <Choice
              id={id}
              describedBy={describedBy}
              className="w-full"
              value={role.presetId ?? NONE}
              options={presetOptions}
              onChange={(value) => void change({ presetId: value === NONE ? null : value })}
            />
          )}
        </Field>
        <Field label={r.level} data-role-level="">
          {({ id, describedBy }) => (
            <Choice
              id={id}
              describedBy={describedBy}
              className="w-full"
              value={role.level ?? NONE}
              options={[{ value: NONE, label: r.levelNone }, ...LEVEL_KEYS.map((level) => ({ value: level, label: t.levels[level] }))]}
              onChange={(value) => void change({ level: value === NONE ? null : (readLevel(value) ?? null) })}
            />
          )}
        </Field>
        <Field label={r.maxAtOnce} data-role-max="">
          {({ id, describedBy }) => (
            <CommitField
              numeric
              id={id}
              describedBy={describedBy}
              placeholder={r.maxAtOncePlaceholder}
              inputClassName="w-24"
              value={role.maxAtOnce === null ? "" : String(role.maxAtOnce)}
              onCommit={async (text) => {
                const refused = await change({ maxAtOnce: text === "" ? null : Number(text) }, ["badCount"]);
                return refused ? fleetTypeErrorText(refused) : null;
              }}
            />
          )}
        </Field>
        <Field label={r.isolation} hint={role.isolation === "shared" ? r.isolationSharedHint : r.isolationOwnHint} data-role-isolation="">
          {({ id, describedBy }) => (
            <Choice
              id={id}
              describedBy={describedBy}
              className="w-full"
              value={role.isolation}
              options={[
                { value: "own", label: r.isolationOwn },
                { value: "shared", label: r.isolationShared },
              ]}
              onChange={(value) => void change({ isolation: value === "shared" ? "shared" : "own" })}
            />
          )}
        </Field>
      </div>
    </ListCard>
  );
}
