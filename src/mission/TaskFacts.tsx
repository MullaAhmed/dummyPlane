import { Fragment, useEffect, type ReactNode } from "react";
import { useStore } from "zustand";
import { AGENTS } from "@/agents/catalog";
import { agentPresetsStore, useAgentPresets } from "@/agentPresets/store";
import { useFleetType } from "@/fleetTypes/useFleetType";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { useActivities } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { useWorkspaces } from "@/store/workspaces";
import { capHold, roleAtWork } from "./caps";
import { useMissionLive } from "./liveSignal";
import { missionMessages } from "./messages";
import { sameName, type Member, type Mission, type PlanRole, type QueuedTask, type SubTask } from "./mission";
import { currentPhaseOf, phaseHold, type PhaseHold } from "./phases";
import { presetState } from "./presets";
import { groupOfMember } from "./sharedGroups";
import { teamAgent } from "./teamModel";
import { waitingOn, waitState } from "./waits";

/**
 * A typed mission's facts about a task, on its rows of the mission panel (docs/fleet.md, "Fleet types"): its role, its
 * phase and the preset its agent starts from, a member's shared worktree, and what holds a waiting task. A Generic task
 * shows only its preset, and nothing at all without one: Generic missions look as they did.
 */

/** A focusable word whose hint reaches the keyboard (as the finished count's): the house focus ring. */
export const HINTED_WORD = "rounded-sm focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none";

/**
 * The fleet's project presets, read once a task of its mission names one (as `useFleetType` reads the types), and
 * followed as they change: a task's preset is called deleted only once they were read (`presetState`).
 */
function usePresetsOf(nodeId: string, wanted: boolean) {
  const workspaceId = useNodes((s) => s.nodes[nodeId]?.workspaceId ?? null);
  const projectId = useWorkspaces((s) => (workspaceId ? (s.workspaces.find((w) => w.id === workspaceId)?.projectId ?? null) : s.projectId));
  useEffect(() => {
    if (wanted && projectId) void agentPresetsStore.getState().load(projectId).catch(() => undefined);
  }, [wanted, projectId]);
  useAgentPresets((s) => s.version);
  useAgentPresets((s) => (projectId ? s.status[projectId] : undefined));
}

/**
 * The task as its row says it: without its phase when that is the strip's current one (`currentPhaseOf`), which the
 * strip above already says. A task of another phase keeps it.
 */
export function withoutCurrentPhase<T extends Pick<SubTask, "phase">>(mission: Mission, task: T): T {
  const current = task.phase ? currentPhaseOf(mission) : undefined;
  return current && task.phase && sameName(task.phase, current) ? { ...task, phase: undefined } : task;
}

/**
 * A task's facts on a quiet line, each said once, in this order: `lead` (why a waiting task waits: the reason first), its
 * role, its phase, its preset (marked when deleted; not said when it is the role's own name; on a team of another CLI, a
 * role's preset reads "no preset (Codex)": presets are Claude's), then `extra` (a member's shared worktree). Nothing when
 * there is none of them. The preset is said once, in the plan that proposes the task: a running or waiting row passes
 * `presetOnce` and keeps only a preset that went wrong (deleted, or none for another CLI), which the person must act on.
 */
export function TaskFacts({ nodeId, task, lead = [], extra = [], presetOnce = false }: { nodeId: string; task: Pick<SubTask, "role" | "phase" | "preset">; lead?: readonly string[]; extra?: readonly string[]; presetOnce?: boolean }) {
  const t = useMessages(missionMessages).typed;
  usePresetsOf(nodeId, task.preset !== undefined);
  const agent = useNodes(() => teamAgent(nodeId));
  const type = useFleetType(nodeId).type;
  const preset = task.preset ? presetState(nodeId, task.preset) : undefined;
  // A role whose type names a preset, on a team that takes none (`planPresets`, `rosterLookup`).
  const role = task.role;
  const presetless = !preset && role && agent !== "claude" && type?.roles.some((r) => sameName(r.name, role.name) && r.presetId !== null);
  // A preset named as its role says nothing more: "Fixer · Fixer preset" is one fact.
  const sameAsRole = preset !== undefined && !preset.deleted && role !== undefined && sameName(role.name, preset.name);
  const facts: { key: string; text: string; tone?: string }[] = [
    ...lead.filter(Boolean).map((text, i) => ({ key: `lead-${i}`, text })),
    ...(role ? [{ key: "role", text: role.name, tone: "text-dp-text-2" }] : []),
    ...(task.phase ? [{ key: "phase", text: t.phase(task.phase) }] : []),
    ...(preset && !sameAsRole && (preset.deleted || !presetOnce) ? [preset.deleted ? { key: "preset", text: t.presetDeleted(preset.name), tone: "text-dp-wait" } : { key: "preset", text: t.preset(preset.name) }] : []),
    ...(presetless ? [{ key: "preset", text: t.noPreset(AGENTS[agent].label) }] : []),
    ...extra.filter(Boolean).map((text, i) => ({ key: `extra-${i}`, text })),
  ];
  if (facts.length === 0) return null;
  return (
    // One line however much it holds: its whole text is the native title of text that truncates (docs/design-system.md, Hints).
    <p data-task-facts className="truncate text-dp-text-3" title={facts.map((fact) => fact.text).join(" · ")}>
      {facts.map((fact, i) => (
        <Fragment key={fact.key}>
          {i > 0 && " · "}
          <span data-fact={fact.key} className={fact.tone}>
            {fact.text}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

/** A member's shared worktree, as its facts say it: the others in it, by name. Nothing for a member of its own worktree. */
export function sharedFact(mission: Mission, member: Member, t: typeof missionMessages): string {
  const group = groupOfMember(mission, member);
  if (!group) return "";
  const others = group.members.filter((m) => m.nodeId !== member.nodeId).map((m) => m.name);
  return others.length > 0 ? t.typed.sharedWith(others.join(", ")) : t.typed.sharedAlone;
}

/** The phase that holds a waiting task, while the mission runs: the queue lists those tasks under one heading (`holdHeading`). */
export const phaseHoldOf = (mission: Mission, task: QueuedTask): PhaseHold | null => (mission.state === "en_cours" ? phaseHold(mission, task) : null);

/** The heading over the tasks a phase holds: "After the Fix gate (4)", "Build opens once Explore settles (3)". */
export function holdHeading(hold: PhaseHold, count: number, t: typeof missionMessages): string {
  if (hold.why === "gate") return t.hold.heading.phaseGate(hold.phase, count);
  return hold.after ? t.hold.heading.phaseBefore(hold.phase, hold.after, count) : t.hold.heading.phaseLater(hold.phase, count);
}

/**
 * What holds a waiting task on its own row: its role at its cap, or a task it waits for whose shared worktree is not
 * merged yet. Only while the mission runs. A phase not open holds it too, but says so once, in a heading (`holdHeading`).
 */
export function holdOf(fleetId: string, mission: Mission, task: QueuedTask, t: typeof missionMessages): string {
  if (mission.state !== "en_cours") return "";
  const cap = capHold(fleetId, mission, task);
  if (cap) return t.hold.cap(cap.role, cap.held, cap.cap);
  // A task done whose work merges only with its shared worktree's (`countsMerged`): what it waits for is that merge.
  const group = waitingOn(mission, task).find((title) => waitState(mission, title) === "unmerged" && mission.members.some((m) => m.shared && !m.handedTo && sameName(m.task, title)));
  return group ? t.hold.group(group) : "";
}

/** The roles with a cap among the mission's tasks, each once (the plan's first, as planned), whatever their case. */
function cappedRoles(mission: Mission): (PlanRole & { maxAtOnce: number })[] {
  const roles: (PlanRole & { maxAtOnce: number })[] = [];
  for (const task of [...(mission.plan ?? []), ...(mission.queue ?? [])]) {
    const role = task.role;
    if (role?.maxAtOnce === undefined || roles.some((r) => sameName(r.name, role.name))) continue;
    roles.push({ ...role, maxAtOnce: role.maxAtOnce });
  }
  return roles;
}

/**
 * "Roles  Journey engineer 2 of 2 · Auditor 1 of 3": each role with a cap, its agents at work against it, as its cap
 * holds the queue (`roleAtWork`: the members at work on its tasks and the new agents on their way). A role at its cap
 * reads in the text's ink. Only while the mission runs, and only on a mission whose tasks have a capped role.
 */
export function CapsLine({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages).caps;
  // Who is at work follows the agents' activity and processes; the seats held, the live signal.
  useMissionLive();
  useActivities();
  useStore(terminalStatusStore, (s) => s.statuses);
  const roles = mission.state === "en_cours" ? cappedRoles(mission) : [];
  if (roles.length === 0) return null;
  const counts: ReactNode[] = roles.map((role, i) => {
    const atWork = roleAtWork(nodeId, mission, role.name);
    const held = atWork.members.length + atWork.coming;
    return (
      <Fragment key={role.name}>
        {i > 0 && " · "}
        <span data-cap={role.name} className={cn("tabular-nums", held >= role.maxAtOnce && "text-dp-text")}>
          {t.role(role.name, held, role.maxAtOnce)}
        </span>
      </Fragment>
    );
  });
  return (
    <div data-caps className="flex h-7 items-center gap-2">
      <Hint label={t.hint} side="bottom">
        <span tabIndex={0} className={cn("shrink-0", HINTED_WORD)}>
          {t.label}
        </span>
      </Hint>
      <span className="min-w-0 truncate text-dp-text-3">{counts}</span>
    </div>
  );
}
