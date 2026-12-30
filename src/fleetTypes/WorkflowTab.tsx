import { useState } from "react";
import { Check, DoorClosed, Plus, X } from "lucide-react";
import type { AgentPreset } from "@/agentPresets/types";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { PROSE } from "@/settings/parts";
import { Hint, IconButton } from "@/shell/buttons";
import { fleetTypesMessages } from "./messages";
import { PhaseCard } from "./PhaseCard";
import { RoleCard } from "./RoleCard";
import { addedPhase, addedRole, phaseRoles } from "./rosterEdit";
import { saveFleetType } from "./save";
import type { FleetRole, FleetType } from "./types";

/** A lane that works in a phase: a filled bar with a tick in it, as the fill alone read as an empty grey field. */
const BAR = "flex h-6 w-full items-center justify-center rounded-md border";
const BAR_ON = "border-dp-accent/60 bg-dp-accent/30 text-dp-text";

/** What the panel beside the grid edits: a lane (a role of the roster) or a phase, by its place in its list. */
type Picked = { kind: "lane"; index: number } | { kind: "phase"; index: number };

type Save = (change: Parameters<typeof saveFleetType>[2], inline?: Parameters<typeof saveFleetType>[3]) => ReturnType<typeof saveFleetType>;

/**
 * A fleet type as a workflow (docs/design/fleets.md, "Role lanes and hand-off"): its roles are lanes, one row each, its
 * phases the columns, left to right, a gate drawn before a phase that asks the user first. A cell says the lane works in
 * that phase: a click turns it on or off. A lane's or a phase's name opens its fields in the panel beside the grid, where
 * it is renamed, moved and removed; "Add a lane" and "Add a phase" stand at the grid's edges. Every change is saved at once,
 * from the type as the store holds it then, as the old Roster and Phases tabs did (their cards are the panel's).
 */
export function WorkflowTab(props: { projectId: string; type: FleetType; presets: readonly AgentPreset[]; presetsReady: boolean }) {
  const { projectId, type } = props;
  const t = useMessages(fleetTypesMessages);
  const w = t.workflow;
  const [picked, setPicked] = useState<Picked | null>(null);
  const save: Save = (change, inline) => saveFleetType(projectId, type.id, change, inline);

  const addLane = () => {
    setPicked({ kind: "lane", index: type.roles.length });
    void save((latest) => ({ roles: addedRole(latest, t.roster.newName) }));
  };
  const addPhase = () => {
    setPicked({ kind: "phase", index: type.phases.length });
    void save((latest) => ({ phases: addedPhase(latest, t.phases.newTitle) }));
  };
  const toggle = (role: FleetRole, phaseIndex: number, on: boolean) =>
    void save((latest) => ({ phases: latest.phases.map((p, at) => (at === phaseIndex ? { ...p, roles: phaseRoles(latest.roles, p, role.name, on) } : p)) }));
  // The panel follows its item when it moves; it closes when the item is removed, or is no longer there (an undo).
  const follow = (by: -1 | 1) => setPicked((now) => (now ? { ...now, index: now.index + by } : now));
  const role = picked?.kind === "lane" ? type.roles[picked.index] : undefined;
  const phase = picked?.kind === "phase" ? type.phases[picked.index] : undefined;
  const open = role !== undefined || phase !== undefined;

  return (
    // The panel stands over the detail's right side (its place is `KIT_DETAIL`'s), so the grid keeps its whole width.
    <div
      data-fleet-workflow
      className="flex min-w-0 flex-col"
      onKeyDown={(event) => {
        // An Escape in a menu of the panel (a select's list, in a portal) is that menu's: React bubbles it here all the same.
        if (event.key === "Escape" && open && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) {
          event.stopPropagation();
          setPicked(null);
        }
      }}
    >
        <div className="flex min-w-0 flex-col gap-3">
          {type.roles.length === 0 && type.phases.length === 0 ? (
            <div data-workflow-empty className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-dp-line p-4">
              <p className={cn("text-(length:--text-ui) leading-5 text-pretty text-dp-text-2", PROSE)}>{w.noLanes}</p>
            </div>
          ) : (
            <div className="overflow-x-auto border-y border-dp-line">
              <table aria-label={w.grid} className="w-full table-fixed border-collapse text-left">
                <thead>
                  <tr className="border-b border-dp-line">
                    <th scope="col" className="w-56 px-1.5 py-2 align-bottom font-medium">
                      <span className="dp-label">{w.lanes}</span>
                    </th>
                    {type.phases.length === 0 ? (
                      <th scope="col" className="px-3 py-2 align-bottom font-medium">
                        <span className="dp-label">{w.wholeMission}</span>
                      </th>
                    ) : (
                      type.phases.map((p, index) => (
                        <th key={p.title} scope="col" className="min-w-24 px-1.5 py-1.5 align-bottom font-medium">
                          <button
                            type="button"
                            data-workflow-phase={p.title}
                            aria-label={w.editPhase(p.title)}
                            aria-pressed={picked?.kind === "phase" && picked.index === index}
                            onClick={() => setPicked({ kind: "phase", index })}
                            className={cn(
                              "flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md px-1.5 py-1 text-left hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent focus-visible:outline-none",
                              picked?.kind === "phase" && picked.index === index && "bg-dp-selected",
                            )}
                          >
                            <span className="flex items-center gap-1.5 text-xs text-dp-text-3 tabular-nums">
                              {w.phaseNumber(index + 1)}
                              {p.gate.trim() !== "" && (
                                <Hint label={w.gate(p.gate)}>
                                  <span data-workflow-gate className="inline-flex items-center gap-1 text-dp-wait">
                                    <DoorClosed aria-hidden className="size-3.5" />
                                    <span className="sr-only">{w.gate(p.gate)}</span>
                                    <span aria-hidden>{w.gateMark}</span>
                                  </span>
                                </Hint>
                              )}
                            </span>
                            <span className="w-full truncate text-(length:--text-ui) font-medium text-dp-text" title={p.title}>
                              {p.title}
                            </span>
                          </button>
                        </th>
                      ))
                    )}
                  </tr>
                </thead>
                <tbody>
                  {/* Phases and no lane yet: the columns stand, and the one row says what a lane is for. */}
                  {type.roles.length === 0 && (
                    <tr>
                      <td colSpan={type.phases.length + 1} data-workflow-empty className="px-3 py-3 text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">
                        {w.noLanes}
                      </td>
                    </tr>
                  )}
                  {type.roles.map((r, index) => {
                    const chosen = picked?.kind === "lane" && picked.index === index;
                    return (
                      <tr key={r.name} data-workflow-lane={r.name} className="border-b border-dp-line last:border-b-0">
                        <th scope="row" className="px-1.5 py-1 font-normal">
                          <button
                            type="button"
                            aria-label={w.editLane(r.name)}
                            aria-pressed={chosen}
                            onClick={() => setPicked({ kind: "lane", index })}
                            className={cn(
                              "flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md px-1.5 py-1.5 text-left hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent focus-visible:outline-none",
                              chosen && "bg-dp-selected",
                            )}
                          >
                            <span className="w-full truncate text-(length:--text-ui) font-medium text-dp-text" title={r.name}>
                              {r.name}
                            </span>
                            <span className="w-full text-xs text-pretty text-dp-text-3">{laneFacts(r, props.presets, props.presetsReady, t)}</span>
                          </button>
                        </th>
                        {type.phases.length === 0 ? (
                          <td className="px-1.5 py-1">
                            <span aria-hidden className={cn(BAR, BAR_ON)}>
                              <Check className="size-3.5" />
                            </span>
                          </td>
                        ) : (
                          type.phases.map((p, phaseIndex) => {
                            const on = p.roles.includes(r.name);
                            // A lane's run through phases in a row reads as one bar: neighbours that are on join up.
                            const before = phaseIndex > 0 && type.phases[phaseIndex - 1].roles.includes(r.name);
                            const after = phaseIndex < type.phases.length - 1 && type.phases[phaseIndex + 1].roles.includes(r.name);
                            return (
                              <td key={p.title} className="px-0 py-1">
                                <Hint label={w.cell(r.name, p.title)}>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={on}
                                    aria-label={w.cell(r.name, p.title)}
                                    data-workflow-cell={`${r.name}|${p.title}`}
                                    onClick={() => toggle(r, phaseIndex, !on)}
                                    className="group/cell flex h-8 w-full items-center px-1.5 focus-visible:outline-none"
                                  >
                                    <span
                                      aria-hidden
                                      className={cn(
                                        BAR,
                                        "transition-colors group-focus-visible/cell:ring-2 group-focus-visible/cell:ring-dp-accent",
                                        on ? cn(BAR_ON, "group-hover/cell:bg-dp-accent/40") : "border-dashed border-dp-line group-hover/cell:border-dp-line-strong",
                                        on && before && "rounded-l-none border-l-transparent",
                                        on && after && "rounded-r-none border-r-transparent",
                                      )}
                                    >
                                      {on && <Check className="size-3.5" />}
                                    </span>
                                  </button>
                                </Hint>
                              </td>
                            );
                          })
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {type.roles.length > 0 && type.phases.length === 0 && <p className="text-xs leading-5 text-pretty text-dp-text-3">{w.noPhases}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" data-add-role onClick={addLane}>
              <Plus data-icon="inline-start" />
              {w.addLane}
            </Button>
            <Button type="button" variant="ghost" size="sm" data-add-phase onClick={addPhase} className="text-dp-text-2 hover:text-dp-text">
              <Plus data-icon="inline-start" />
              {w.addPhase}
            </Button>
          </div>
        </div>
        {open && (
          <aside
            data-workflow-panel={picked?.kind}
            aria-label={role ? w.editLane(role.name) : phase ? w.editPhase(phase.title) : undefined}
            className="dp-solid-ground absolute inset-y-0 right-0 z-10 flex w-[min(26rem,100%)] flex-col gap-2 overflow-y-auto border-l border-dp-line bg-dp-surface px-4 pt-3 pb-6 shadow-dp-float"
          >
            <div className="flex items-center justify-between">
              <span className="dp-label">{role ? w.laneTitle : w.phaseTitle}</span>
              <IconButton label={w.close} onClick={() => setPicked(null)}>
                <X />
              </IconButton>
            </div>
            {role && picked && (
              <RoleCard
                key={`lane:${picked.index}`}
                projectId={projectId}
                type={type}
                role={role}
                index={picked.index}
                count={type.roles.length}
                presets={props.presets}
                presetsReady={props.presetsReady}
                save={save}
                onMoved={follow}
                onRemoved={() => setPicked(null)}
              />
            )}
            {phase && picked && (
              <PhaseCard key={`phase:${picked.index}`} type={type} phase={phase} index={picked.index} save={save} onMoved={follow} onRemoved={() => setPicked(null)} hideRoles />
            )}
          </aside>
        )}
    </div>
  );
}

/** A lane's facts in one quiet line: its kit, its level, how many of its agents work at once, its worktree when shared. */
function laneFacts(role: FleetRole, presets: readonly AgentPreset[], presetsReady: boolean, t: typeof fleetTypesMessages): string {
  const w = t.workflow;
  const preset = role.presetId === null ? w.presetNone : (presets.find((p) => p.id === role.presetId)?.name ?? (presetsReady ? t.roster.presetDeleted : t.roster.presetReading));
  return [preset, role.level ? t.levels[role.level] : null, role.maxAtOnce !== null ? w.width(role.maxAtOnce) : null, role.isolation === "shared" ? w.shared : null].filter(Boolean).join(" · ");
}
