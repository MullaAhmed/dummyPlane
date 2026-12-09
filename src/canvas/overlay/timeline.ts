import { messages } from "@/i18n";
import type { BudgetTone } from "@/mission/mission";
import type { MemberBudget } from "@/mission/store";
import { nodesMessages } from "@/nodes/messages";
import type { Step, StepState } from "@/nodes/steps";

/**
 * Between the terminal's bottom edge and its frieze, in scene units. The budget
 * bar lies in it; the frieze is drawn at the scene's scale.
 */
export const TIMELINE_GAP = 3;

/** A frieze's own height: an 8px row for the step marks, 1px, then one 12px line for the step's title (titles truncate, never wrap). */
export const TIMELINE_HEIGHT = 21;

/**
 * What a terminal's frieze takes under it, in scene units. Whatever stands
 * below a terminal (the next row of a group, a spawned agent) must keep at
 * least this far from its bottom edge, plus air (see ROW_GAP, src/agents/groupLayout.ts).
 */
export const TIMELINE_ROOM = TIMELINE_GAP + TIMELINE_HEIGHT;

/** Done, running, to come, failed. */
export const STEP_COLOR: Record<StepState, string> = {
  fait: "var(--dp-ok)",
  en_cours: "var(--dp-accent)",
  a_venir: "var(--dp-text-3)",
  echec: "var(--dp-danger)",
};

export interface Dot {
  x: number;
  /** The width a title may take under its dot. */
  slot: number;
  title: string;
  state: StepState;
  color: string;
}

/** One dot per step, evenly spread, half a slot from each end. */
export function dotsOf(steps: readonly Step[], width: number): Dot[] {
  const slot = width / steps.length;
  return steps.map((step, i) => ({ x: slot * (i + 0.5), slot, title: step.title, state: step.state, color: STEP_COLOR[step.state] }));
}

/**
 * A budget's colour: none while it is within limits (the second text ink: colour marks what is not normal, never the
 * normal case), the wait colour past 80 % (a warning, not the ink), the danger colour past 100 %, where a mark and the
 * word "over" say it too (`BudgetTime`). A budget that is only a target takes the second text ink, whatever its time:
 * never a warning nor an error.
 */
export const BUDGET_COLOR: Record<BudgetTone, string> = { ok: "var(--dp-text-2)", late: "var(--dp-wait)", over: "var(--dp-danger)", target: "var(--dp-text-2)" };

/** A bar's title: "22 / 50 min" while the agent works; once it reported, how that ended ("Done in 22 min of 50"). */
export function budgetTitle({ spent, budget, report, target }: MemberBudget): string {
  const t = messages(nodesMessages).budgetBar;
  const minutes = Math.floor(spent);
  if (report === "termine") return t.done(minutes, budget);
  if (report === "bloque") return t.blocked(minutes, budget);
  if (report === "echec") return t.failed(minutes, budget);
  return target ? t.target(minutes, budget) : t.spent(minutes, budget);
}
