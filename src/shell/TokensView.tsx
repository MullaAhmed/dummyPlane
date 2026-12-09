import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { AGENTS } from "@/agents/catalog";
import { InlineProblem } from "@/components/InlineProblem";
import { useMessages } from "@/i18n";
import { tokenUsage, type TokenReport } from "@/ipc/tokens";
import { logError } from "@/lib/errorToast";
import { sessionOf, useNodes } from "@/store/nodes";
import { bars, byAgent, total } from "@/usage/tokens";
import { formatTokens } from "@/usage/usage";
import { IconButton } from "./buttons";
import { shellMessages } from "./messages";

/**
 * The tokens Claude Code logged over 30 days: a column per day
 * and the part of each agent. Read from the logs on the disk when opened;
 * nothing leaves the machine.
 */
export function TokensView({ onBack }: { onBack: () => void }) {
  const u = useMessages(shellMessages).usage;
  const nodes = useNodes((s) => s.nodes);
  const hasProfiles = useAccounts((s) => s.profiles.length > 0);
  const [report, setReport] = useState<TokenReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    void loadAccounts();
    let alive = true;
    tokenUsage().then(
      (next) => alive && setReport(next),
      (failure: unknown) => {
        if (!alive) return;
        logError(u.tokensFailed, failure);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
    return () => {
      alive = false;
    };
  }, [u, attempt]);

  // The Claude conversations of dummyPlane's own agents, by the id it gave them.
  const names = new Map<string, string>();
  for (const record of Object.values(nodes)) {
    const session = sessionOf(record);
    if (session?.agent === "claude" && session.sessionId) names.set(session.sessionId, session.name || AGENTS[session.agent].label);
  }

  const columns = report ? bars(report.days) : [];
  const sum = report ? report.days.reduce((n, day) => n + total(day.counts), 0) : 0;
  const peak = Math.max(0, ...columns.map((column) => column.total));
  return (
    <div data-tokens className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
      <div className="flex items-center gap-2">
        {/* The link that opened this view is gone: Back takes the keyboard, or it would fall to the page. */}
        <IconButton autoFocus label={u.tokensBack} onClick={onBack} className="-ml-1">
          <ArrowLeft />
        </IconButton>
        <p className="dp-label">{u.tokensTitle}</p>
      </div>
      {hasProfiles && (
        <p data-tokens-scope className="text-xs text-dp-text-3">
          {u.tokensDefaultOnly}
        </p>
      )}
      {error ? (
        <InlineProblem
          place="row"
          title={u.tokensFailed}
          next={u.tokensNext}
          error={error}
          action={{
            label: u.tokensRetry,
            onClick: () => {
              setError(null);
              setAttempt((n) => n + 1);
            },
          }}
        />
      ) : !report ? (
        <p className="text-xs text-dp-text-2">{u.tokensLoading}</p>
      ) : sum === 0 ? (
        <p className="text-xs text-dp-text-2">{u.tokensEmpty}</p>
      ) : (
        <>
          <section className="flex flex-col gap-1.5">
            {/* The figures, read by a screen reader; the columns below only draw them. */}
            <table data-tokens-table className="sr-only">
              <caption>{u.tokensChart(formatTokens(peak))}</caption>
              <thead>
                <tr>
                  <th scope="col">{u.tokensDayColumn}</th>
                  <th scope="col">{u.tokensLegendTotal}</th>
                  <th scope="col">{u.tokensLegend}</th>
                </tr>
              </thead>
              <tbody>
                {columns.map((column) => (
                  <tr key={column.date}>
                    <th scope="row">{column.date}</th>
                    <td>{formatTokens(column.total)}</td>
                    <td>{formatTokens(column.counts.output)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div aria-hidden className="flex h-24 items-end gap-0.5">
              {columns.map((column) => (
                <div
                  key={column.date}
                  data-day={column.date}
                  title={u.tokensDay(column.date, formatTokens(column.total), formatTokens(column.counts.output))}
                  className="flex h-full min-w-0 flex-1 flex-col justify-end"
                >
                  {/* The day's total in the tertiary text tone (a graphic must read at 3:1), its output part in the accent. */}
                  <div data-day-total className="flex flex-col justify-end overflow-hidden rounded-xs bg-dp-text-3" style={{ height: `${column.height * 100}%` }}>
                    <div className="bg-dp-accent" style={{ height: `${column.outputShare * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-between font-mono text-xs text-dp-text-3">
              <span>{columns[0]?.date.slice(5)}</span>
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <span aria-hidden className="size-1.5 rounded-full bg-dp-text-3" />
                  {u.tokensLegendTotal}
                </span>
                <span className="flex items-center gap-1">
                  <span aria-hidden className="size-1.5 rounded-full bg-dp-accent" />
                  {u.tokensLegend}
                </span>
              </span>
              <span>{columns[columns.length - 1]?.date.slice(5)}</span>
            </div>
          </section>
          <section className="flex flex-col gap-1.5">
            <p className="dp-label">{u.tokensByAgent}</p>
            {byAgent(report.sessions, names, u.tokensOtherSessions).map((row) => (
              <div key={row.label} data-agent-row className="flex flex-col text-xs">
                <div className="flex items-center gap-2">
                  <span className={row.other ? "text-dp-text-2" : "text-dp-text"}>{row.label}</span>
                  {row.model && <span className="truncate font-mono text-xs text-dp-text-3">{row.model}</span>}
                  <span className="ml-auto font-mono text-dp-text">{formatTokens(total(row.counts))}</span>
                </div>
                <span className="font-mono text-xs text-dp-text-3">
                  {u.tokensDetail(formatTokens(row.counts.input), formatTokens(row.counts.output), formatTokens(row.counts.cacheRead + row.counts.cacheWrite))}
                </span>
              </div>
            ))}
          </section>
          {report.models.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <p className="dp-label">{u.tokensByModel}</p>
              {report.models.map((model) => (
                <div key={model.model} className="flex items-center gap-2 text-xs">
                  <span className="truncate font-mono text-dp-text-2">{model.model}</span>
                  <span className="ml-auto font-mono text-dp-text">{formatTokens(total(model.counts))}</span>
                </div>
              ))}
            </section>
          )}
        </>
      )}
      <p className="text-xs text-dp-text-3">
        {report ? `${u.tokensFiles(report.filesScanned)}${report.truncated ? ` · ${u.tokensTruncated}` : ""} · ` : ""}
        {u.tokensLocal}
      </p>
    </div>
  );
}
