import { useMemo } from "react";
import { barPlans, usePlans, type PlanWindow } from "./plans";
import type { Limits } from "./usage";

/**
 * The limits of the Claude account the title bar's meter shows (`barPlans`), chats and terminals alike: what Home's week
 * and the overnight check's warning read. Null while none is known.
 */
export function usePlanLimits(): Limits | null {
  const plans = usePlans();
  return useMemo(() => {
    const plan = barPlans(plans).find((one) => one.cli === "claude");
    if (!plan) return null;
    const of = (kind: PlanWindow["kind"]) => plan.windows.find((w) => w.kind === kind)?.limit;
    const fiveHour = of("session");
    const sevenDay = of("week");
    const models = plan.windows.flatMap((w) => (w.kind === "model" ? [{ key: w.key, label: w.model!, limit: w.limit }] : []));
    return { ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}), models, at: plan.at };
  }, [plans]);
}
