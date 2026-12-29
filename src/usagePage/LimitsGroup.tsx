import { AGENTS } from "@/agents/catalog";
import { useGrace } from "@/components/EmptyState";
import { useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { formatAgo } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { GroupBlock, SETTING_HINT, SettingsGroup } from "@/settings/parts";
import { LimitBar } from "@/usage/LimitBar";
import { usageMessages } from "@/usage/messages";
import type { Plan, PlanWindow } from "@/usage/plans";
import { currentLimit } from "@/usage/usage";
import { usagePageMessages } from "./messages";

/** A reading older than this says its age: the plan may stand elsewhere by now. */
export const OLD = 30 * 60_000;

/** One window: its name, when it starts again, how much of it is used, and the line that fills. */
function WindowRow({ window, now }: { window: PlanWindow; now: number }) {
  const t = useMessages(usagePageMessages).limits;
  const { whole } = useMessages(usageMessages);
  const { usedPercent, resetsAt } = currentLimit(window.limit, now);
  // In words too: a bar's colour alone says nothing to who does not tell it.
  const state = usedPercent >= 100 ? t.reached : usedPercent >= 90 ? t.nearly : null;
  return (
    <div data-limit={window.key} className="flex flex-col gap-1.5 py-2.5 last:pb-0">
      <div className="flex items-baseline gap-2 text-(length:--text-ui) leading-5">
        {/* Side by side, or the second under the first, whole: neither is broken in two. */}
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 whitespace-nowrap">
          <span className="font-medium text-dp-text">{whole(window)}</span>
          <span className="text-xs leading-5 text-dp-text-3">
            {state && <span className={usedPercent >= 100 ? "text-dp-danger" : "text-dp-text"}>{state}</span>}
            {state && resetsAt !== null && " · "}
            {resetsAt !== null && t.resets(formatClock(resetsAt, now))}
          </span>
        </span>
        <span className="ml-auto shrink-0 font-mono whitespace-nowrap text-dp-text tabular-nums">{t.used(Math.round(usedPercent))}</span>
      </div>
      <LimitBar usedPercent={usedPercent} className="h-1.5 w-full" />
    </div>
  );
}

function PlanColumn({ plan, now }: { plan: Plan; now: number }) {
  const t = useMessages(usagePageMessages).limits;
  const cli = AGENTS[plan.cli].label;
  const old = plan.at > 0 && now - plan.at > OLD;
  return (
    <section data-plan={plan.id} className="flex min-w-0 flex-col">
      <h5 className="flex items-baseline gap-2">
        <span className="dp-label min-w-0 truncate">{plan.name ? t.account(cli, plan.name) : cli}</span>
        {old && (
          <span data-old className="shrink-0 text-xs text-dp-text-3">
            {t.old(formatAgo(plan.at, now))}
          </span>
        )}
      </h5>
      {plan.windows.length > 0 ? (
        plan.windows.map((window) => <WindowRow key={window.key} window={window} now={now} />)
      ) : (
        <p className={cn("pt-2.5", SETTING_HINT)}>{plan.trouble === "noPlan" ? t.noPlan : t.failed}</p>
      )}
    </section>
  );
}

/** Each account's plan, chats and terminals in one figure. `loading`: the engine is still to say its own; `notAgain`: a new reading failed. */
export function LimitsGroup({ plans, loading, notAgain }: { plans: readonly Plan[]; loading: boolean; notAgain: boolean }) {
  const t = useMessages(usagePageMessages).limits;
  const now = useNow(30_000);
  const late = useGrace(loading);
  return (
    <SettingsGroup label={t.title} data-usage-limits="">
      <GroupBlock>
        {plans.length > 0 ? (
          <div className="grid gap-x-12 gap-y-6 @xl/form:grid-cols-2">
            {plans.map((plan) => (
              <PlanColumn key={plan.id} plan={plan} now={now} />
            ))}
          </div>
        ) : (
          <p className={cn("min-h-5", SETTING_HINT)}>{loading ? late && t.loading : t.none}</p>
        )}
        {notAgain && plans.length > 0 && <p className="pt-3 text-xs text-dp-text-2">{t.notAgain}</p>}
      </GroupBlock>
    </SettingsGroup>
  );
}
