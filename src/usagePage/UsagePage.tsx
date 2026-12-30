import { useEffect, useState } from "react";
import { ChartColumn, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUsageRead, type UsageRead } from "@/engine/usageRead";
import { useMessages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { EmptyPane, FORM_COLUMN, FORM_PAGE, HeadActions, PAGE_WIDTH, SectionActions, SectionHeader, SETTING_HINT } from "@/settings/parts";
import { IconButton, AccentButton } from "@/shell/buttons";
import { useWorkWindowPlace } from "@/shell/lane";
import { laneInDock } from "@/shell/layout";
import { askLimits, useEngineUsage } from "@/usage/engineUsage";
import { usePlans } from "@/usage/plans";
import { DetailGroup } from "./DetailGroup";
import { LimitsGroup } from "./LimitsGroup";
import { usagePageMessages } from "./messages";
import { loadPrices } from "./prices";
import { SpendingGroup } from "./SpendingGroup";
import { dropOtherPeriods, readSpending, useSpending } from "./spendingStore";
import { answerUsage, useUsageEngine } from "./usageEngine";

/** The project's Usage tab: it fills the docked frame (shell/ProjectView.tsx), as the Chat view and the Library do. */
export function UsageWorkspace() {
  const t = useMessages(usagePageMessages);
  const lane = laneInDock(useWorkWindowPlace());
  return (
    <section
      data-usage-page
      tabIndex={-1}
      aria-label={t.title}
      className={cn("@container/page flex min-w-0 flex-1 flex-col text-dp-text outline-none", PAGE_WIDTH.form)}
      style={{ paddingRight: lane }}
    >
      <UsagePage />
    </section>
  );
}

/** The two answers, side by side: 'Not now' beside the question, never under a menu. */
function Answers() {
  const t = useMessages(usagePageMessages).ask;
  const say = (answer: UsageRead) => void answerUsage(answer);
  return (
    <>
      <AccentButton data-usage-allow onClick={() => say("allowed")}>
        {t.allow}
      </AccentButton>
      <Button type="button" variant="ghost" data-usage-not-now onClick={() => say("denied")} className="text-(length:--text-ui) text-dp-text-2 hover:text-dp-text">
        {t.notNow}
      </Button>
    </>
  );
}

/** What stands where the spending would, before the person says yes. */
function Asked({ denied }: { denied: boolean }) {
  const t = useMessages(usagePageMessages).ask;
  return (
    <div data-usage-ask className="flex flex-col items-start gap-3">
      <div>
        <p className="text-(length:--text-ui) leading-5 font-medium text-dp-text">{denied ? t.denied : t.title}</p>
        <p className={cn("max-w-[62ch]", SETTING_HINT)}>{t.what}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {denied ? (
          <Button type="button" variant="outline" data-usage-allow onClick={() => void answerUsage("allowed")}>
            {t.allow}
          </Button>
        ) : (
          <Answers />
        )}
      </div>
    </div>
  );
}

/** What the agents used, chats and terminals alike: how far each plan is, what was spent, and the rest folded. */
export function UsagePage() {
  const t = useMessages(usagePageMessages);
  const answer = useUsageRead();
  const allowed = answer === "allowed";
  const plans = usePlans();
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const { engine, retry } = useUsageEngine(allowed);
  const connection = engine.state === "connected" ? engine.connection : null;
  const period = useSpending((s) => s.period);
  const spending = useSpending((s) => s.read[s.period]);
  const reading = useSpending((s) => Boolean(s.reading[s.period]));
  const asking = useEngineUsage((s) => s.asking);
  const heard = useEngineUsage((s) => s.readings !== null);
  const [notAgain, setNotAgain] = useState(false);
  const now = useNow(30_000);

  const limits = (fresh: boolean) => {
    if (!connection) return;
    setNotAgain(false);
    askLimits(connection, { fresh }).catch((error: unknown) => {
      console.warn("the account limits were not read again", error);
      setNotAgain(true);
    });
  };
  useEffect(() => {
    if (allowed) limits(false);
    // Once for each connection: a render changes nothing to ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, connection]);
  useEffect(() => {
    if (allowed && connection) void readSpending(connection, period, { fresh: false });
  }, [allowed, connection, period]);

  useEffect(() => {
    if (allowed && connection) loadPrices(connection).catch((error: unknown) => console.warn("the prices of models were not read", error));
  }, [allowed, connection]);

  const priced = () => {
    dropOtherPeriods();
    if (connection) void readSpending(connection, period, { fresh: true });
  };
  const again = () => {
    if (!connection) return retry();
    limits(true);
    void readSpending(connection, period, { fresh: true });
  };

  const busy = reading || asking;
  const readAt = spending?.readAt || Math.max(0, ...plans.map((plan) => plan.at));
  return (
    <HeadActions.Provider value={actions}>
      <SectionHeader title={t.title} description={t.about} actionsRef={setActions} />
      {allowed && (
        <SectionActions>
          <span role="status" data-usage-read-at className="text-xs text-dp-text-3">
            {busy ? t.reading : readAt > 0 && t.readAgo(formatAgo(readAt, now))}
          </span>
          <IconButton label={t.again} aria-busy={busy} disabled={busy} onClick={again}>
            <RefreshCw aria-hidden className={busy ? "motion-safe:animate-spin" : undefined} />
          </IconButton>
        </SectionActions>
      )}
      {answer === null && plans.length === 0 ? (
        <EmptyPane icon={ChartColumn} title={t.ask.title} data-usage-ask="" actions={<Answers />}>
          {t.ask.what}
        </EmptyPane>
      ) : (
        <div className={FORM_PAGE}>
          <div className={FORM_COLUMN}>
            <LimitsGroup plans={plans} loading={allowed && (engine.state === "starting" || (engine.state === "connected" && (!heard || asking)))} notAgain={notAgain} />
            <SpendingGroup engine={engine} onRetry={again} onPriced={priced} ask={allowed ? undefined : <Asked denied={answer === "denied"} />} />
            <DetailGroup allowed={allowed} />
          </div>
        </div>
      )}
    </HeadActions.Provider>
  );
}
