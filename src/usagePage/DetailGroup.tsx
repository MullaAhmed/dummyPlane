import { useEffect, useState, type ReactNode } from "react";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { AGENTS } from "@/agents/catalog";
import { InlineProblem } from "@/components/InlineProblem";
import { useMessages } from "@/i18n";
import { formatClock, formatDecimal } from "@/i18n/format";
import { tokenUsage, type TokenReport } from "@/ipc/tokens";
import { logError } from "@/lib/errorToast";
import { formatDuration } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { FoldedGroup, GroupBlock, SETTING_HINT, ToggleRow } from "@/settings/parts";
import { sessionOf, terminalOf, useNodes, type NodeRecord } from "@/store/nodes";
import { threadsTotal, useCodexUsage } from "@/usage/codexUsage";
import { geminiTokens, useGeminiUsage } from "@/usage/geminiUsage";
import { byAgent, total } from "@/usage/tokens";
import { formatTokens, liveCacheSessions, totals } from "@/usage/usage";
import { useUsage } from "@/usage/usageStore";
import { usagePageMessages } from "./messages";
import { costText, FIGURES_HEAD } from "./SpendingGroup";
import { answerUsage } from "./usageEngine";

/** The Claude conversations of the canvas's agents, by the id of their session: a terminal's, or a chat's. */
export function sessionNames(nodes: Readonly<Record<string, NodeRecord>>): Map<string, string> {
  const names = new Map<string, string>();
  for (const record of Object.values(nodes)) {
    const session = sessionOf(record);
    if (session?.agent !== "claude") continue;
    const name = session.name || AGENTS[session.agent].label;
    for (const id of [session.sessionId, terminalOf(record)?.engine?.sessionId]) if (id) names.set(id, name);
  }
  return names;
}

function Head({ children }: { children: ReactNode }) {
  return <h5 className="dp-label pb-1">{children}</h5>;
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-4 py-1 text-(length:--text-ui) leading-5">
      <span className="min-w-0 truncate text-dp-text-2">{label}</span>
      <span className="ml-auto shrink-0 text-right font-mono whitespace-nowrap text-dp-text tabular-nums">{children}</span>
    </div>
  );
}

/** The tokens of each agent's sessions over 30 days, read in Claude's folder on this PC, once the group is unfolded. */
function ByAgent() {
  const t = useMessages(usagePageMessages);
  const d = t.detail;
  const nodes = useNodes((s) => s.nodes);
  const hasProfiles = useAccounts((s) => s.profiles.length > 0);
  const [report, setReport] = useState<TokenReport | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    void loadAccounts();
    let over = false;
    tokenUsage().then(
      (next) => !over && setReport(next),
      (failure: unknown) => {
        if (over) return;
        logError(d.agentsFailed, failure);
        setError(failure);
      },
    );
    return () => {
      over = true;
    };
  }, [d, attempt]);
  if (error !== null) {
    const retry = () => {
      setError(null);
      setAttempt((n) => n + 1);
    };
    return <InlineProblem place="row" title={d.agentsFailed} next={d.agentsNext} error={error} action={{ label: t.tryAgain, onClick: retry }} />;
  }
  const rows = report ? byAgent(report.sessions, sessionNames(nodes), d.others) : [];
  const notes = [hasProfiles && d.defaultOnly, report?.truncated && d.cutShort].filter((note): note is string => Boolean(note));
  return (
    <div data-by-agent className="flex flex-col">
      <div className={cn("flex justify-between", FIGURES_HEAD, "pb-1")}>
        <h5 className="font-normal">{d.byAgent}</h5>
        {rows.length > 0 && <span>{t.spending.tokens}</span>}
      </div>
      {rows.length === 0 ? (
        <p className={SETTING_HINT}>{report ? d.agentsEmpty : d.agentsLoading}</p>
      ) : (
        <div className="flex flex-col divide-y divide-dp-line border-t border-dp-line">
          {rows.map((row) => (
            <div key={row.label} data-agent-row className="flex items-baseline gap-2 py-1 text-(length:--text-ui) leading-5">
              <span className={cn("min-w-0 truncate", row.other ? "text-dp-text-2" : "text-dp-text")}>{row.label}</span>
              {row.model && <span className="shrink-0 text-xs text-dp-text-3">{modelLabel(row.model)}</span>}
              <span className="ml-auto shrink-0 font-mono whitespace-nowrap text-dp-text tabular-nums">{formatTokens(total(row.counts))}</span>
            </div>
          ))}
        </div>
      )}
      {notes.map((note) => (
        <p key={note} data-agents-note className="pt-2 text-xs text-dp-text-3">
          {note}
        </p>
      ))}
    </div>
  );
}

/** What the terminals' status lines said since dummyPlane opened: nothing here is read from a disk or asked of anyone. */
function SinceOpened() {
  const t = useMessages(usagePageMessages).detail;
  const sessions = useUsage((s) => s.sessions);
  const codex = useCodexUsage((s) => threadsTotal(s.threads));
  const gemini = useGeminiUsage((s) => geminiTokens(s.sessions));
  const sum = totals(Object.values(sessions));
  return (
    <div data-since-opened className="flex flex-col">
      <Head>{t.since(sum.sessions)}</Head>
      <Row label={t.cost}>{costText(sum.costUsd)}</Row>
      <Row label={t.apiTime}>{formatDuration(sum.apiMs)}</Row>
      <Row label={t.elapsed}>{formatDuration(sum.wallMs)}</Row>
      <Row label={t.lines}>
        +{sum.linesAdded} −{sum.linesRemoved}
      </Row>
      <Row label={t.co2}>{sum.co2Grams > 0 && sum.co2Grams < 10 ? formatDecimal(sum.co2Grams, 1) : Math.round(sum.co2Grams)} g</Row>
      {codex > 0 && <Row label={t.cliTokens(AGENTS.codex.label)}>{formatTokens(codex)}</Row>}
      {gemini > 0 && <Row label={t.cliTokens(AGENTS.gemini.label)}>{formatTokens(gemini)}</Row>}
      <p data-co2-source className="pt-1 text-xs text-dp-text-3">
        {t.co2Source}
      </p>
    </div>
  );
}

function PromptCache() {
  const t = useMessages(usagePageMessages).detail;
  const sessions = useUsage((s) => s.sessions);
  const nodes = useNodes((s) => s.nodes);
  const now = useNow(30_000);
  const live = liveCacheSessions(Object.values(sessions), new Set(Object.keys(nodes)));
  if (live.length === 0) return null;
  return (
    <GroupBlock>
      <Head>{t.cache}</Head>
      {live.map((s) => {
        const cache = s.cache!;
        const warm = cache.warm && (cache.expiresAt === null || cache.expiresAt > now);
        const name = sessionOf(nodes[s.nodeId])?.name || AGENTS.claude.label;
        return (
          <Row key={s.sessionId} label={[name, s.model?.name].filter(Boolean).join(" · ")}>
            {warm ? t.warm(cache.hitRatio !== null ? Math.round(cache.hitRatio * 100) : null, cache.expiresAt ? formatClock(cache.expiresAt, now) : null) : t.cold}
          </Row>
        );
      })}
    </GroupBlock>
  );
}

/** What is looked at now and then, folded; and, last, the place to take the permission back (`allowed`). */
export function DetailGroup({ allowed }: { allowed: boolean }) {
  const t = useMessages(usagePageMessages);
  const [opened, setOpened] = useState(false);
  return (
    <FoldedGroup label={t.detail.title} summary={t.detail.holds} onUnfold={() => setOpened(true)} data-usage-detail="">
      {allowed && opened && (
        <GroupBlock>
          <ByAgent />
        </GroupBlock>
      )}
      <GroupBlock>
        <SinceOpened />
      </GroupBlock>
      <PromptCache />
      {allowed && <ToggleRow data-usage-read="" label={t.ask.toggle} hint={t.ask.what} checked onCheckedChange={(on) => void answerUsage(on ? "allowed" : "denied")} />}
    </FoldedGroup>
  );
}
