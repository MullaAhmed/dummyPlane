import { Fragment, useEffect } from "react";
import { AGENTS } from "@/agents/catalog";
import { agentPresetsStore, useAgentPresets } from "@/agentPresets/store";
import { useFleetType } from "@/fleetTypes/useFleetType";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useNodes } from "@/store/nodes";
import { projectIdOf } from "@/store/places";
import { useWorkspaces } from "@/store/workspaces";
import { laneOf } from "./lanes";
import { missionMessages } from "./messages";
import { sameName, type Mission, type QueuedTask, type SubTask } from "./mission";
import { currentPhaseOf, phaseHold, type PhaseHold } from "./phases";
import { presetState } from "./presets";
import { teamAgent } from "./teamModel";
import { waitingOn, waitState } from "./waits";

/**
 * A typed mission's facts about a task, on its rows of the mission panel (docs/fleet.md, "Fleet types"): its role, its
 * phase and the preset its agent starts from, and what holds a waiting task. A one-off Generic task shows only its preset,
 * and nothing at all without one.
 */

/** A focusable word whose hint reaches the keyboard (as the finished count's): the house focus ring. */
export const HINTED_WORD = "rounded-sm focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none";

/**
 * The fleet's project presets, read once a task of its mission names one (as `useFleetType` reads the types), and
 * followed as they change: a task's preset is called deleted only once they were read (`presetState`).
 */
function usePresetsOf(nodeId: string, wanted: boolean) {
  const workspaceId = useNodes((s) => s.nodes[nodeId]?.workspaceId ?? null);
  const projectId = useWorkspaces((s) => (workspaceId ? projectIdOf(workspaceId) : s.projectId));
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
 * lane (its role, or the lane a Generic plan named), its phase, its preset (marked when deleted; not said when it is the
 * role's own name; on a team of another CLI, a role's preset reads "no preset (Codex)": presets are Claude's). Nothing
 * when there is none of them. Under its lane's name the row says no lane (`laneSaid`). The preset is said once, in the plan
 * that proposes the task: a running or waiting row passes `presetOnce` and keeps only a preset that went wrong (deleted, or
 * none for another CLI), which the person must act on. `wrap`: in a narrow column, on as many lines as it takes.
 */
export function TaskFacts({ nodeId, task, lead = [], presetOnce = false, laneSaid = false, wrap = false, className }: { nodeId: string; task: Pick<SubTask, "role" | "lane" | "phase" | "preset">; lead?: readonly string[]; presetOnce?: boolean; laneSaid?: boolean; wrap?: boolean; className?: string }) {
  const t = useMessages(missionMessages).typed;
  usePresetsOf(nodeId, task.preset !== undefined);
  const agent = useNodes(() => teamAgent(nodeId));
  const type = useFleetType(nodeId).type;
  const preset = task.preset ? presetState(nodeId, task.preset) : undefined;
  // A role whose type names a preset, on a team that takes none (`planPresets`, `rosterLookup`).
  const role = task.role;
  const lane = laneSaid ? undefined : laneOf(task);
  const presetless = !preset && role && agent !== "claude" && type?.roles.some((r) => sameName(r.name, role.name) && r.presetId !== null);
  // A preset named as its role says nothing more: "Fixer · Fixer preset" is one fact.
  const sameAsRole = preset !== undefined && !preset.deleted && role !== undefined && sameName(role.name, preset.name);
  const facts: { key: string; text: string; tone?: string }[] = [
    ...lead.filter(Boolean).map((text, i) => ({ key: `lead-${i}`, text })),
    ...(lane ? [{ key: lane.kind === "role" ? "role" : "lane", text: lane.kind === "role" ? lane.name : t.lane(lane.name), tone: "text-dp-text-2" }] : []),
    ...(task.phase ? [{ key: "phase", text: t.phase(task.phase) }] : []),
    ...(preset && !sameAsRole && (preset.deleted || !presetOnce) ? [preset.deleted ? { key: "preset", text: t.presetDeleted(preset.name), tone: "text-dp-wait" } : { key: "preset", text: t.preset(preset.name) }] : []),
    ...(presetless ? [{ key: "preset", text: t.noPreset(AGENTS[agent].label) }] : []),
  ];
  if (facts.length === 0) return null;
  return (
    // One line however much it holds: its whole text is the native title of text that truncates (docs/design-system.md, Hints).
    <p data-task-facts className={cn("text-dp-text-3", !wrap && "truncate", className)} title={wrap ? undefined : facts.map((fact) => fact.text).join(" · ")}>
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

/** The phase that holds a waiting task, while the mission runs: the queue lists those tasks under one heading (`holdHeading`). */
export const phaseHoldOf = (mission: Mission, task: QueuedTask): PhaseHold | null => (mission.state === "en_cours" ? phaseHold(mission, task) : null);

/** The heading over the tasks a phase holds: "After the Fix gate (4)", "Build opens once Explore settles (3)"; with no count inside a lane. */
export function holdHeading(hold: PhaseHold, count: number | undefined, t: typeof missionMessages): string {
  if (hold.why === "gate") return t.hold.heading.phaseGate(hold.phase, count);
  return hold.after ? t.hold.heading.phaseBefore(hold.phase, hold.after, count) : t.hold.heading.phaseLater(hold.phase, count);
}

/** The same reason inside a line, for the one task a lane has next: "after the Fix gate", "once Explore settles". */
function phaseReason(hold: PhaseHold, t: typeof missionMessages): string {
  if (hold.why === "gate") return t.hold.next.gate(hold.phase);
  return hold.after ? t.hold.next.before(hold.after) : t.hold.next.later(hold.phase);
}

/**
 * Why a waiting task waits, the reason first, then the tasks it still waits for: a shared worktree to merge, its phase
 * when no heading over it says so (`sayPhase`), the titles of `waitsFor` not in yet (all of them before the mission runs). Its lane at its width is the lane's own line, never repeated on each of its tasks.
 */
export function reasonsOf(mission: Mission, task: QueuedTask, t: typeof missionMessages, sayPhase = false): string[] {
  const running = mission.state === "en_cours";
  const waits = running || mission.state === "terminee" ? waitingOn(mission, task) : (task.waitsFor ?? []);
  const phase = running && sayPhase ? phaseHold(mission, task) : null;
  // A task done whose work merges only with its shared worktree's (`countsMerged`): what it waits for is that merge.
  const group = running ? waits.find((title) => waitState(mission, title) === "unmerged" && mission.members.some((m) => m.shared && !m.handedTo && sameName(m.task, title))) : undefined;
  const others = waits.filter((title) => title !== group);
  return [phase ? phaseReason(phase, t) : "", group ? t.hold.group(group) : "", others.length > 0 ? t.waitsFor(others.join(", ")) : ""].filter(Boolean);
}
