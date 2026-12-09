import { useMessages } from "@/i18n";
import { useNow } from "@/lib/useNow";
import { GeneratedText } from "@/openui/GeneratedText";
import type { Mission } from "./mission";
import { missionMessages } from "./messages";
import { phasesLeft } from "./phases";
import { READING } from "./reading";
import { morningFigures, morningNext, morningReport, type MorningNext, type MorningRow } from "./morning";

/** The figure order of the headline: what was done first, what is still open last. */
const FIGURES = ["done", "failed", "blocked", "unfinished", "left", "waiting"] as const;

function Rows({ title, rows }: { title: string; rows: MorningRow[] }) {
  const t = useMessages(missionMessages);
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="font-medium text-dp-text">{t.morning.count(title, rows.length)}</span>
      <ul className="flex flex-col gap-0.5">
        {rows.map((row, i) => (
          <li key={`${row.agent}-${row.task}-${i}`} className="rounded-md bg-dp-card px-2 py-1">
            <div className="flex items-center gap-2">
              <span className="min-w-0 truncate text-dp-text">{row.task}</span>
              {row.status && row.status !== "termine" && <span className="shrink-0 text-dp-danger">{t.report[row.status]}</span>}
              {row.merged && <span className="shrink-0">{t.merged}</span>}
              <span className="ml-auto shrink-0 font-mono text-dp-text-3 tabular-nums">
                {row.minutes === undefined ? row.agent : `${row.agent} · ${t.spent(row.minutes, row.budgetMin)}`}
              </span>
            </div>
            {/* The agent's own words, drawn (Markdown, or the text of its OpenUI Lang), whole in a bounded scroller. */}
            {row.summary && (
              <div data-morning-summary className="max-h-28 overflow-y-auto">
                <GeneratedText text={row.summary} compact />
              </div>
            )}
            <p className="truncate font-mono text-dp-text-3">{row.branch}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The next step, said once, pointing at what the foot below offers. */
function nextWords(next: MorningNext, t: typeof missionMessages): string {
  switch (next.kind) {
    case "stop":
      return t.morning.next.stop(next.running);
    case "land":
      return t.morning.next.land(next.target);
    case "clean":
      return t.morning.next.clean;
  }
}

/**
 * What the user reads on coming back: how the night went in one line (its figures in mono), the one next step, then what
 * to check by hand, done, failed, not finished, time spent.
 */
export function MorningReportView({ mission }: { mission: Mission }) {
  const t = useMessages(missionMessages);
  const now = useNow(60_000);
  const report = morningReport(mission, now);
  const figures = morningFigures(report);
  const told = FIGURES.filter((key) => figures[key] > 0);
  return (
    <div data-morning className="flex flex-col gap-2">
      <header className="flex items-center gap-2">
        <span className={READING}>{t.morning.title}</span>
        <span className="ml-auto font-mono text-dp-text-3 tabular-nums">{t.morning.time(report.elapsedMin, report.awayMin)}</span>
      </header>
      {/* The night in one line: counts first, so the outcome needs no counting of the sections below. */}
      <p data-morning-figures className={READING}>
        {told.length === 0
          ? t.morning.nothing
          : told.map((key, i) => (
              <span key={key}>
                {i > 0 && " · "}
                <span className="font-mono tabular-nums">{figures[key]}</span> {t.morning.figure[key]}
              </span>
            ))}
      </p>
      <p data-morning-next className="text-(length:--text-ui) text-dp-text">
        {nextWords(morningNext(mission, report, mission.landing && !phasesLeft(mission) ? mission.landing.target : undefined), t)}
      </p>
      {report.check.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="font-medium text-dp-text">{t.morning.count(t.morning.check, report.check.length)}</span>
          <ul className="flex list-disc flex-col gap-0.5 pl-4">
            {report.check.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      <Rows title={t.morning.done} rows={report.done} />
      <Rows title={t.morning.failed} rows={report.failed} />
      <Rows title={t.morning.unfinished} rows={report.unfinished} />
      <Rows title={t.morning.left} rows={report.left} />
      {report.waiting.length > 0 && <p>{t.morning.waiting(report.waiting.map((task) => task.title).join(", "))}</p>}
    </div>
  );
}
