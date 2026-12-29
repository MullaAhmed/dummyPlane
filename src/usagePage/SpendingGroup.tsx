import type { ReactNode } from "react";
import { useGrace } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelToggleItem } from "@/components/PanelTabs";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { formatDecimal } from "@/i18n/format";
import { cn } from "@/lib/utils";
import { GroupBlock, SETTING_HINT, SettingsGroup } from "@/settings/parts";
import { formatTokens } from "@/usage/usage";
import { usagePageMessages } from "./messages";
import { PERIODS, type Period, type Spending, type SpendingBar } from "./spending";
import { choosePeriod, useSpending } from "./spendingStore";
import type { UsageEngine } from "./usageEngine";

/** "$48.20", "$1,204.00", "<$0.01": a cost as a person reads it, two decimals. */
export const costText = (usd: number): string =>
  usd > 0 && usd < 0.005 ? "<$0.01" : `$${formatDecimal(usd, 2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

/** "1 Dec", or "14:05" for an hour. */
const whenOf = (key: string, byHour: boolean) =>
  byHour ? new Date(key).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function Stat({ label, value, about, ...data }: { label: string; value: string; about: string } & { [key: `data-${string}`]: string | undefined }) {
  return (
    <div {...data} className="flex min-w-0 flex-col">
      <span className="text-xs text-dp-text-2">{label}</span>
      <span className="text-2xl font-medium tracking-tight text-dp-text">{value}</span>
      <span className="text-xs text-dp-text-3">{about}</span>
    </div>
  );
}

function Chart({ bars, byHour }: { bars: readonly SpendingBar[]; byHour: boolean }) {
  const t = useMessages(usagePageMessages).spending;
  const peak = Math.max(0, ...bars.map((bar) => bar.tokens));
  const title = byHour ? t.anHour : t.aDay;
  return (
    <div className="flex flex-col gap-1.5">
      {/* The figures for a screen reader; the columns below only draw them. */}
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{byHour ? t.hour : t.day}</th>
            <th scope="col">{t.tokens}</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((bar) => (
            <tr key={bar.key}>
              <th scope="row">{whenOf(bar.key, byHour)}</th>
              <td>{formatTokens(bar.tokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-hidden className="flex justify-between gap-4 text-xs text-dp-text-3">
        <span>{title}</span>
        <span className="font-mono">{t.peak(formatTokens(peak))}</span>
      </div>
      <div aria-hidden data-chart className="flex h-22 items-end gap-0.5 border-b border-dp-line">
        {bars.map((bar) => (
          <span key={bar.key} data-bar={bar.key} title={t.bar(whenOf(bar.key, byHour), formatTokens(bar.tokens))} className="group/bar flex h-full min-w-0 flex-1 items-end">
            {/* A day something was used in never vanishes. In the third ink: a graphic must read at 3:1. */}
            <span className="block w-full rounded-t-[4px] bg-dp-text-3 group-hover/bar:bg-dp-text-2" style={{ height: bar.tokens === 0 ? 0 : `max(2px, ${(bar.tokens / peak) * 100}%)` }} />
          </span>
        ))}
      </div>
      <div aria-hidden className="flex justify-between font-mono text-xs text-dp-text-3">
        <span>{bars.length > 0 && whenOf(bars[0].key, byHour)}</span>
        <span>{byHour ? t.now : bars.length > 0 && whenOf(bars[bars.length - 1].key, false)}</span>
      </div>
    </div>
  );
}

/** A row of a name and its figures at the right. */
const FIGURES_ROW = "grid grid-cols-[minmax(0,1fr)_5.5rem_5rem] gap-x-4 py-1 @xl/form:grid-cols-[minmax(0,1fr)_7rem_6rem]";
export const FIGURES_HEAD = "text-xs font-normal text-dp-text-3";

function Models({ models }: { models: Spending["models"] }) {
  const t = useMessages(usagePageMessages).spending;
  return (
    <div role="table" aria-label={t.byModel} className="flex flex-col divide-y divide-dp-line">
      <div role="row" className={cn(FIGURES_ROW, FIGURES_HEAD)}>
        <span role="columnheader">{t.byModel}</span>
        <span role="columnheader" className="text-right">
          {t.tokens}
        </span>
        <span role="columnheader" className="text-right">
          {t.cost}
        </span>
      </div>
      {models.map((model) => (
        <div key={model.key} role="row" data-model={model.label} className={cn(FIGURES_ROW, "text-(length:--text-ui) leading-5")}>
          <span role="cell" title={model.label} className="truncate text-dp-text">
            {model.label}
          </span>
          <span role="cell" className="text-right font-mono whitespace-nowrap text-dp-text-2 tabular-nums">
            {formatTokens(model.tokens)}
          </span>
          {model.costUsd === null ? (
            <span role="cell" className="text-right text-xs leading-5 text-dp-text-3">
              {t.noPrice}
            </span>
          ) : (
            <span role="cell" className="text-right font-mono whitespace-nowrap text-dp-text tabular-nums">
              {costText(model.costUsd)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function Figures({ spending, period }: { spending: Spending; period: Period }) {
  const t = useMessages(usagePageMessages).spending;
  if (spending.tokens === 0 && spending.costUsd === 0) return <p className={SETTING_HINT}>{t.empty[period]}</p>;
  const notes = [spending.partial && t.partial, spending.noPrices ? t.noPrices : spending.unpricedTokens > 0 && t.unpriced(formatTokens(spending.unpricedTokens))].filter((note): note is string => Boolean(note));
  return (
    <>
      <div className="grid gap-x-12 gap-y-3 @md/form:grid-cols-2">
        <Stat data-stat="cost" label={t.cost} value={costText(spending.costUsd)} about={t.costAbout} />
        <Stat data-stat="tokens" label={t.tokens} value={formatTokens(spending.tokens)} about={t.tokensAbout} />
      </div>
      <Chart bars={spending.bars} byHour={period === 1} />
      <Models models={spending.models} />
      {notes.map((note) => (
        <p key={note} data-spending-note className="text-xs text-dp-text-2">
          {note}
        </p>
      ))}
    </>
  );
}

/** What the agents spent over the period chosen. `ask` stands in its place while the person has not said yes. */
export function SpendingGroup({ engine, onRetry, ask }: { engine: UsageEngine; onRetry: () => void; ask?: ReactNode }) {
  const t = useMessages(usagePageMessages);
  const s = t.spending;
  const period = useSpending((state) => state.period);
  const spending = useSpending((state) => state.read[state.period]);
  const readFailed = useSpending((state) => state.failed[state.period]);
  const failed = engine.state === "failed" ? engine.error : readFailed;
  const broken = engine.state === "failed" || readFailed !== undefined;
  const late = useGrace(!spending && !broken);
  return (
    <SettingsGroup label={s.title} data-usage-spending="">
      <GroupBlock className="flex flex-col gap-4">
        {ask ?? (
          <>
            <ToggleGroup type="single" aria-label={s.period} value={String(period)} onValueChange={(value) => value && choosePeriod(Number(value) as Period)} className="rounded-lg bg-dp-card p-[3px]">
              {PERIODS.map((days) => (
                <PanelToggleItem key={days} value={String(days)} data-period={days}>
                  {s.periods[days]}
                </PanelToggleItem>
              ))}
            </ToggleGroup>
            {engine.state === "absent" && !spending ? (
              <p className={SETTING_HINT}>{s.absent}</p>
            ) : (
              broken && <InlineProblem place="row" title={s.failed} next={s.failedNext} error={failed} action={{ label: t.tryAgain, onClick: onRetry }} />
            )}
            {spending ? <Figures spending={spending} period={period} /> : !broken && engine.state !== "absent" && <p className={cn("min-h-5", SETTING_HINT)}>{late && s.counting}</p>}
          </>
        )}
      </GroupBlock>
    </SettingsGroup>
  );
}
