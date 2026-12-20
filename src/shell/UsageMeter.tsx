import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowRight } from "lucide-react";
import { BUDGET_COLOR } from "@/canvas/overlay/timeline";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isAvailable, useAgents } from "@/agents/agentsStore";
import { agentsWith } from "@/agents/capabilities";
import { AGENTS } from "@/agents/catalog";
import { useMessages } from "@/i18n";
import { formatClock, formatDecimal } from "@/i18n/format";
import { formatDuration } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { sessionOf, useNodes } from "@/store/nodes";
import { currentLimit, formatTokens, formatUsd, limitTone, liveCacheSessions, totals, type Limit, type Limits } from "@/usage/usage";
import { usePlanLimits } from "@/usage/planLimits";
import { asLimit, threadsTotal, useCodexUsage } from "@/usage/codexUsage";
import { geminiTokens, useGeminiUsage } from "@/usage/geminiUsage";
import { useUsage } from "@/usage/usageStore";
import { Hint, HintedButton } from "./buttons";
import { barMenuOffset } from "./layout";
import { shellMessages } from "./messages";
import { TokensView } from "./TokensView";

function Bar({ limit, wide = false }: { limit: Limit; wide?: boolean }) {
  const tone = limitTone(limit.usedPercent);
  return (
    <span data-tone={tone} className={wide ? "block h-1.5 w-full rounded-full bg-dp-line" : "block h-1 w-8 rounded-full bg-dp-line"}>
      <span className="block h-full rounded-full" style={{ width: `${Math.min(100, limit.usedPercent)}%`, backgroundColor: BUDGET_COLOR[tone] }} />
    </span>
  );
}

/**
 * The installed CLIs whose usage dummyPlane reads (`usage` in the capability table: Claude's status lines today), named
 * for the meter. Empty before the agents are looked for, and on a PC without one: then there is nothing to meter.
 */
function useUsageSources(): string[] {
  const agents = useAgents((s) => s.agents);
  return useMemo(
    () =>
      agentsWith("usage")
        .filter((id) => isAvailable(agents, id))
        .map((id) => AGENTS[id].label),
    [agents],
  );
}

/** The limits as of now: a window past its reset shows as reset. */
function useCurrentLimits(): Limits | null {
  const limits = usePlanLimits();
  const now = useNow(60_000);
  if (!limits) return null;
  return {
    ...limits,
    fiveHour: limits.fiveHour && currentLimit(limits.fiveHour, now),
    sevenDay: limits.sevenDay && currentLimit(limits.sevenDay, now),
    models: limits.models.map((m) => ({ ...m, limit: currentLimit(m.limit, now) })),
  };
}

/**
 * The title bar's usage, named for its source ("Claude usage"): the plan's session and week from Claude's status lines,
 * and the detail of this run's sessions on a click. Not drawn without a CLI whose usage dummyPlane reads, nor before it
 * has figures: a meter with nothing to say is noise (a PC without Claude never has any).
 */
export function UsageMeter() {
  const t = useMessages(shellMessages);
  const u = t.usage;
  const sources = useUsageSources();
  const limits = useCurrentLimits();
  const hasLimits = !!(limits?.fiveHour || limits?.sevenDay || limits?.models.length);
  const hasSessions = useUsage((s) => Object.keys(s.sessions).length > 0);
  const codexPlan = useCodexUsage((s) => s.plan);
  const hasCodex = useCodexUsage((s) => s.plan !== null || Object.keys(s.threads).length > 0);
  const hasGemini = useGeminiUsage((s) => Object.keys(s.sessions).length > 0);
  if (sources.length === 0 || (!hasLimits && !hasSessions && !hasCodex && !hasGemini)) return null;
  const source = sources.join(" · ");
  const shownLimits = hasLimits || !!codexPlan;
  return (
    <Popover>
      <PopoverTrigger asChild>
        {/* The hint says what the figures are; it stays shut while the popover is open. */}
        <HintedButton
          hint={shownLimits ? u.titleWithLimits(source) : u.titleWithoutLimits(source)}
          variant="ghost"
          size="xs"
          data-usage
          // Last to give way in a bar too narrow for it (TitleBar): its end is cut, the count beside it stays whole.
          className="min-w-0 shrink justify-start gap-2 overflow-hidden rounded-md px-1.5 font-mono font-normal tabular-nums text-dp-text-2 hover:text-dp-text"
        >
          {!shownLimits ? (
            u.title(source)
          ) : (
            <>
              {hasLimits && <span className="text-dp-text-3">{AGENTS.claude.label}</span>}
              {limits?.fiveHour && (
                <span className="flex items-center gap-1">
                  {u.session} {t.percent(Math.round(limits.fiveHour.usedPercent))}<Bar limit={limits.fiveHour} />
                </span>
              )}
              {limits?.sevenDay && (
                <span className="flex items-center gap-1">
                  {u.week} {t.percent(Math.round(limits.sevenDay.usedPercent))}<Bar limit={limits.sevenDay} />
                </span>
              )}
              {limits?.models.map((m) => (
                <span key={m.key} className="flex items-center gap-1">
                  {m.label} {t.percent(Math.round(m.limit.usedPercent))}<Bar limit={m.limit} />
                </span>
              ))}
              {codexPlan && (
                <>
                  <span className="text-dp-text-3">{AGENTS.codex.label}</span>
                  {codexPlan.windows.map((window) => (
                    <span key={window.windowMinutes} className="flex items-center gap-1">
                      {u.windowOf(window.windowMinutes)} {t.percent(Math.round(window.usedPercent))}
                      <Bar limit={asLimit(window)} />
                    </span>
                  ))}
                </>
              )}
            </>
          )}
        </HintedButton>
      </PopoverTrigger>
      {/* It opens under the meter, its right edge on the meter's, inside the window; the toasts keep clear of it. */}
      <PopoverContent side="bottom" align="end" sideOffset={barMenuOffset(24)} data-rail-overlay="" className="w-[380px]">
        <UsageContent source={source} />
      </PopoverContent>
    </Popover>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <p className="dp-label">{title}</p>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-dp-text-2">{label}</span>
      <span className="ml-auto text-right font-mono text-dp-text">{children}</span>
    </div>
  );
}

function LimitRow({ label, limit, now }: { label: string; limit: Limit; now: number }) {
  const t = useMessages(shellMessages);
  return (
    <div className="flex flex-col gap-1">
      <Row label={label}>
        {t.percent(Math.round(limit.usedPercent))}
        {limit.resetsAt ? t.usage.resumes(formatClock(limit.resetsAt, now)) : ""}
      </Row>
      <Bar limit={limit} wide />
    </div>
  );
}

/**
 * The usage detail, or the 30-day tokens it links to. The keyboard follows the swap: Tokens takes
 * it on its Back, and Back hands it to the link that opened it, never to the page behind the popover.
 */
function UsageContent({ source }: { source: string }) {
  const [tokens, setTokens] = useState(false);
  const link = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (tokens || !returning.current) return;
    returning.current = false;
    link.current?.focus();
  }, [tokens]);
  return tokens ? (
    <TokensView
      onBack={() => {
        returning.current = true;
        setTokens(false);
      }}
    />
  ) : (
    <UsageDetail source={source} tokensLink={link} onTokens={() => setTokens(true)} />
  );
}

function UsageDetail({ source, onTokens, tokensLink }: { source: string; onTokens: () => void; tokensLink: RefObject<HTMLButtonElement | null> }) {
  const t = useMessages(shellMessages);
  const u = t.usage;
  const limits = useCurrentLimits();
  const sessions = useUsage((s) => s.sessions);
  const nodes = useNodes((s) => s.nodes);
  const now = useNow(30_000);
  const list = Object.values(sessions);
  const warm = liveCacheSessions(list, new Set(Object.keys(nodes)));
  const sum = totals(list);
  const hasLimits = !!(limits?.fiveHour || limits?.sevenDay || limits?.models.length);
  const codexPlan = useCodexUsage((s) => s.plan);
  const codexTokens = useCodexUsage((s) => threadsTotal(s.threads));
  const geminiTokensUsed = useGeminiUsage((s) => geminiTokens(s.sessions));
  const fable = limits?.models.find((m) => m.label === "Fable");
  const nameOf = (nodeId: string) => {
    const session = sessionOf(nodes[nodeId]);
    return session ? session.name || AGENTS[session.agent].label : u.closedSession;
  };
  return (
    <div data-usage-detail className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
      <Section title={u.limitsTitle}>
        {!limits || !hasLimits ? (
          // One line, not three empty rows and a missing week: nothing was sent.
          <p data-no-limits className="text-xs text-dp-text-3">
            {u.noLimits(source)}
          </p>
        ) : (
          <>
            {limits.fiveHour ? <LimitRow label={u.session5h} limit={limits.fiveHour} now={now} /> : <Row label={u.session5h}>—</Row>}
            {limits.sevenDay ? <LimitRow label={u.weekAll} limit={limits.sevenDay} now={now} /> : <Row label={u.weekAll}>—</Row>}
            {fable ? (
              <LimitRow label={u.weekFable} limit={fable.limit} now={now} />
            ) : (
              <div className="flex flex-col gap-0.5">
                <Row label={u.weekFable}>
                  <span className="font-sans text-dp-text-3">{u.notSent}</span>
                </Row>
                {/* Why, in words anyone can reach, rather than a native title on plain text. */}
                <p data-not-sent-why className="text-xs text-dp-text-3">
                  {u.notSentHint}
                </p>
              </div>
            )}
            {limits.models
              .filter((m) => m.label !== "Fable")
              .map((m) => (
                <LimitRow key={m.key} label={u.weekModel(m.label)} limit={m.limit} now={now} />
              ))}
          </>
        )}
      </Section>
      {(codexPlan || codexTokens > 0) && (
        <Section title={u.planTitle(AGENTS.codex.label, codexPlan?.planType ?? null)}>
          {codexPlan?.windows.map((window) => (
            <LimitRow key={window.windowMinutes} label={u.windowOf(window.windowMinutes)} limit={asLimit(window)} now={now} />
          ))}
          {codexTokens > 0 && <Row label={u.threadsTokens}>{formatTokens(codexTokens)}</Row>}
        </Section>
      )}
      {/* Gemini shows no plan windows: its tokens alone, so no bar. */}
      {geminiTokensUsed > 0 && (
        <Section title={u.cliTokens(AGENTS.gemini.label)}>
          <Row label={u.threadsTokens}>{formatTokens(geminiTokensUsed)}</Row>
        </Section>
      )}
      <Section title={u.sessionsTitle(sum.sessions)}>
        <Row label={u.totalCost}>{formatUsd(sum.costUsd)}</Row>
        <Row label={u.apiTime}>{formatDuration(sum.apiMs)}</Row>
        <Row label={u.wallTime}>{formatDuration(sum.wallMs)}</Row>
        <Row label={u.code}>
          <span className="text-dp-ok">+{sum.linesAdded}</span> <span className="text-dp-danger">−{sum.linesRemoved}</span>
        </Row>
        <div className="flex flex-col gap-0.5">
          <Row label={u.co2}>{sum.co2Grams < 10 ? formatDecimal(sum.co2Grams, 1) : Math.round(sum.co2Grams)} g</Row>
          {/* The source is the hint: what the line says is the caveat a person needs. */}
          <Hint label={u.co2Source} side="bottom">
            <p data-co2-source tabIndex={0} className="text-xs text-dp-text-3 focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none">
              {u.co2Hint}
            </p>
          </Hint>
        </div>
      </Section>
      {sum.byModel.length > 0 && (
        <Section title={u.byModel}>
          {sum.byModel.map((m) => (
            <Row key={m.name} label={m.name}>
              {formatUsd(m.costUsd)} · {u.tokens(formatTokens(m.inputTokens), formatTokens(m.outputTokens))}
            </Row>
          ))}
        </Section>
      )}
      {warm.length > 0 && (
        <Section title={u.cache}>
          {warm
            .map((s) => (
              <Row key={s.sessionId} label={`${nameOf(s.nodeId)} · ${s.model?.name ?? ""}`}>
                {s.cache!.warm && (s.cache!.expiresAt === null || s.cache!.expiresAt > now)
                  ? u.warm(s.cache!.hitRatio !== null ? Math.round(s.cache!.hitRatio * 100) : null, s.cache!.expiresAt ? formatClock(s.cache!.expiresAt, now) : null)
                  : u.cold}
              </Row>
            ))}
        </Section>
      )}
      <Button
        ref={tokensLink}
        variant="ghost"
        size="xs"
        data-tokens-link
        onClick={onTokens}
        className="-ml-2 self-start rounded-md px-2 font-normal text-dp-accent-ink hover:text-dp-accent-ink"
      >
        {u.tokensLink} <ArrowRight />
      </Button>
      <p className="text-xs text-dp-text-3">{u.footnote}</p>
    </div>
  );
}
