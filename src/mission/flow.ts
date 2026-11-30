import type { FleetType } from "@/fleetTypes/types";

/**
 * A typed mission's flow (docs/design/fleets.md, "The switches, as built"): its fleet type's phases and switches as
 * they stood when its plan was proposed, and where the mission stands in them. Kept with the mission, as a task keeps
 * its role (`PlanRole`): the queue, the clock and the stall watch read it at once, without waiting for the fleet types,
 * and a type edited or deleted since never changes a mission under way. None on Generic, nor on a type without phases
 * whose budgets are enforced: nothing in it would change a thing. The rules that read it are `./phases`'.
 */

/** One phase of the flow: its title, its gate and the roles that work in it, as the type held them. */
export interface FlowPhase {
  title: string;
  /** The question the user answers before it opens; "" for none. The first phase's is the go-ahead's own question. */
  gate: string;
  /** Names of the roster's roles that work in it; none: any role of the roster. */
  roles: string[];
}

export interface MissionFlow {
  /** In order; may be empty (a type without phases whose budgets are targets). */
  phases: FlowPhase[];
  /**
   * "whole": the go-ahead approves every phase; a later gate is the Manager's to ask (need_user, then pass_gate).
   * "phase": the plan holds the first phase; each later one is planned by the Fleet and approved at its gate as an
   * amendment. Never "phase" without phases.
   */
  approval: "whole" | "phase";
  /** Budgets are targets only, as at night (`budgetTargets`). */
  targets?: true;
  /** The phases opened, by title, in order: the first at the go-ahead, a later one once the one before settled and its gate was passed. Never closed again. */
  opened: string[];
  /** The phases whose tasks were planned: every one at the go-ahead of a whole plan; under "phase", one once tasks of it were added or approved. */
  planned: string[];
  /** The phase whose gate the Manager asked the user (`need_user` with `gate`), "whole" approval: `pass_gate` opens only it. */
  asked?: string;
  /** What was told of each phase's coming, as `<phase>:<kind>`, once typed: never twice, even after a restart. */
  told?: string[];
  /** The gates passed, "whole" approval, in order: by the user's own click in the mission panel, or by the Manager's pass_gate with their answer. */
  passed?: PassedGate[];
}

/** A gate passed (`./phases` passGate, passGateByUser): its phase, who passed it, and the user's answer ("" for none given in the panel). */
export interface PassedGate {
  phase: string;
  by: "user" | "manager";
  answer: string;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const names = (raw: unknown) => (Array.isArray(raw) ? raw.map(text).filter((name) => name !== "") : []);

/**
 * The flow a mission of `type` runs: its phases and switches, nothing opened yet. Undefined when it would change nothing
 * (no phase, budgets enforced): such a mission runs as today's.
 */
export function flowOf(type: Pick<FleetType, "phases" | "switches">): MissionFlow | undefined {
  const phases = type.phases.filter((phase) => text(phase.title)).map((phase) => ({ title: phase.title.trim(), gate: text(phase.gate), roles: names(phase.roles) }));
  const targets = type.switches.budgets === "targets";
  if (phases.length === 0 && !targets) return undefined;
  return { phases, approval: phases.length > 0 && type.switches.planApproval === "phase" ? "phase" : "whole", ...(targets ? { targets: true as const } : {}), opened: [], planned: [] };
}

/** A saved flow; undefined when absent or unreadable. A title it names that is no phase of it is let go. */
export function readFlow(raw: unknown): MissionFlow | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const phases = Array.isArray(r.phases)
    ? r.phases.flatMap((entry): FlowPhase[] => {
        const p = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
        const title = text(p.title);
        return title ? [{ title, gate: text(p.gate), roles: names(p.roles) }] : [];
      })
    : [];
  const targets = r.targets === true;
  if (phases.length === 0 && !targets) return undefined;
  const ofFlow = (list: unknown) => names(list).filter((title, i, all) => phases.some((p) => p.title === title) && all.indexOf(title) === i);
  const asked = text(r.asked);
  const told = names(r.told);
  const passed = Array.isArray(r.passed)
    ? r.passed.flatMap((entry): PassedGate[] => {
        const g = (typeof entry === "object" && entry !== null ? entry : {}) as Record<string, unknown>;
        const phase = text(g.phase);
        return phase && phases.some((p) => p.title === phase) && (g.by === "user" || g.by === "manager") ? [{ phase, by: g.by, answer: text(g.answer) }] : [];
      })
    : [];
  return {
    phases,
    approval: r.approval === "phase" && phases.length > 0 ? "phase" : "whole",
    ...(targets ? { targets: true as const } : {}),
    opened: ofFlow(r.opened),
    planned: ofFlow(r.planned),
    ...(asked && phases.some((p) => p.title === asked) ? { asked } : {}),
    ...(told.length > 0 ? { told } : {}),
    ...(passed.length > 0 ? { passed } : {}),
  };
}

/** Its budgets are only targets: told once passed, never at 80 % nor toasted at twice the budget. A night's always are. */
export const budgetTargets = (mission: { overnight?: boolean; flow?: MissionFlow }) => mission.overnight === true || mission.flow?.targets === true;
