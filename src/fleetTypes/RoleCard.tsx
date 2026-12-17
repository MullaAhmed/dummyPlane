import { Choice } from "@/agentPresets/PresetEditor";
import type { AgentPreset } from "@/agentPresets/types";
import { useMessages } from "@/i18n";
import { LEVELS, readLevel, type Level } from "@/mission/router";
import { CommitField, Field, ListCard } from "./fields";
import { fleetTypesMessages } from "./messages";
import { changeRole, moved, removeRole } from "./rosterEdit";
import { fleetTypeErrorText, saveFleetType } from "./save";
import type { FleetRole, FleetType } from "./types";

/** Radix's Select holds no empty value: the choice of none (the Fleet's own kit, the plan's level). */
const NONE = "none";
const LEVEL_KEYS = Object.keys(LEVELS) as Level[];
/** What of a role's name a refusal is said in place for. */
const NAME_REFUSALS = ["blankRole", "roleTooLong", "roleTwice"] as const;

/**
 * One lane of a fleet type (a role of its roster), edited in the workflow's panel: its name, what it does, its agent
 * preset, its level, how many of its agents work at once and its worktree. Each change is computed from the type as the
 * store holds it now and saved at once; a role renamed is renamed in the phases that name it, a role removed leaves them.
 */
export function RoleCard(props: {
  projectId: string;
  type: FleetType;
  role: FleetRole;
  index: number;
  count: number;
  presets: readonly AgentPreset[];
  presetsReady: boolean;
  save: (change: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => ReturnType<typeof saveFleetType>;
  /** Told once the role moved or was removed: the workflow's panel follows it. */
  onMoved?: (by: -1 | 1) => void;
  onRemoved?: () => void;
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
      onMove={(by) => {
        void save((latest) => ({ roles: moved(latest.roles, index, by) }));
        props.onMoved?.(by);
      }}
      onRemove={() => {
        void save((latest) => removeRole(latest, index));
        props.onRemoved?.();
      }}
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
