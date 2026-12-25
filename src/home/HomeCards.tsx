import type { ComponentProps, ReactNode } from "react";
import { useStore } from "zustand";
import { AGENTS } from "@/agents/catalog";
import { AgentMark } from "@/agents/marks/AgentMark";
import { Figure } from "@/components/Figure";
import { Figures } from "@/components/Figures";
import { SectionCard, SectionRow, SectionRows } from "@/components/SectionCard";
import { ShareBar, shareStep } from "@/components/ShareBar";
import { messages, useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { formatClock } from "@/i18n/format";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { wordInk } from "@/nodes/terminal/pill";
import { goToPlane, openNotification } from "@/notifications/go";
import { agentRamStore, useRamTotal } from "@/store/agentRam";
import { projectsStore } from "@/store/projects";
import { currentLimit } from "@/usage/usage";
import { usePlanLimits } from "@/usage/planLimits";
import type { Finish, HomeAgent, HomeView } from "./homeView";
import { homeMessages } from "./messages";

/** A row that goes somewhere: the whole of it is the button, its fill the only thing that changes under the pointer. */
function GoRow({ children, className, ...rest }: ComponentProps<"button">) {
  return (
    <SectionRow className="py-1">
      <button
        type="button"
        {...rest}
        className={cn(
          "-mx-1.5 flex w-[calc(100%+0.75rem)] min-w-0 cursor-pointer flex-wrap items-center gap-x-2 rounded-md px-1.5 py-1 text-left outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70",
          className,
        )}
      >
        {children}
      </button>
    </SectionRow>
  );
}

/** Mark, name, its CLI's mark and project: what every row of an agent starts with. The project gives way first. */
function Who({ agent }: { agent: HomeAgent }) {
  return (
    <>
      <StatusDot state={DOT_OF_TONE[agent.tone]} />
      <span className="max-w-[55%] shrink-0 truncate font-medium text-dp-text">{agent.name}</span>
      <AgentMark agent={agent.cli} className="size-3.5 shrink-0" />
      <span className="sr-only">{AGENTS[agent.cli].label}</span>
      <span className="min-w-0 flex-1 basis-14 truncate text-xs text-dp-text-2">{agent.projectName}</span>
    </>
  );
}

const go = (agent: HomeAgent) => void goToPlane({ projectId: agent.projectId, workspaceId: agent.workspaceId, nodeId: agent.id }, agent.name);

export function NeedsYouCard({ agents }: { agents: readonly HomeAgent[] }) {
  const t = useMessages(homeMessages).needsYou;
  const now = Date.now();
  const when = (agent: HomeAgent) =>
    agent.since === undefined ? agent.label : agent.tone === "waiting" ? t.since(agent.label, formatClock(agent.since, now)) : t.at(agent.label, formatClock(agent.since, now));
  return (
    <SectionCard data-home-card="needs-you" title={t.title} count={agents.length}>
      <SectionRows>
        {agents.map((agent) => (
          <GoRow key={agent.id} data-agent={agent.id} onClick={() => go(agent)}>
            <Who agent={agent} />
            <span className={cn("ml-auto shrink-0 text-xs whitespace-nowrap", wordInk(agent.tone))}>
              <Figures text={when(agent)} />
            </span>
          </GoRow>
        ))}
      </SectionRows>
    </SectionCard>
  );
}

export function DoneTodayCard({ finishes }: { finishes: readonly Finish[] }) {
  const t = useMessages(homeMessages).doneToday;
  const now = Date.now();
  return (
    <SectionCard data-home-card="done-today" title={t.title} count={finishes.length}>
      <SectionRows>
        {finishes.map(({ entry, name, projectName }) => (
          <GoRow key={entry.id} data-finish={entry.id} onClick={() => void openNotification(entry)}>
            <StatusDot state="done" />
            <span className="max-w-[55%] shrink-0 truncate font-medium text-dp-text">{name}</span>
            <span className="min-w-0 flex-1 basis-14 truncate text-xs text-dp-text-2">{projectName}</span>
            <span className="ml-auto shrink-0 font-mono text-xs text-dp-text-2 tabular-nums">{formatClock(entry.at, now)}</span>
            {/* Under the name, past the mark. */}
            {entry.description && <span className="w-full truncate pl-4 text-xs text-dp-text-2">{entry.description}</span>}
          </GoRow>
        ))}
      </SectionRows>
    </SectionCard>
  );
}

function Tile({ children, className, ...rest }: ComponentProps<"div"> & { children: ReactNode }) {
  return (
    <div {...rest} className={cn("dp-glass-strong flex min-w-0 flex-col justify-between gap-3 rounded-xl p-4", className)}>
      {children}
    </div>
  );
}

/** The largest agents each get a part of the bar; the rest are one. */
const LARGEST = 3;

function MemoryTile({ running }: { running: boolean }) {
  const t = useMessages(homeMessages).figures;
  const total = useRamTotal();
  const bytes = useStore(agentRamStore, (s) => s.bytes);
  const held = Object.entries(bytes).sort((a, b) => b[1] - a[1]);
  const parts = held.slice(0, LARGEST).map(([id, value], i) => ({ key: id, value, tone: shareStep(i) }));
  const rest = held.slice(LARGEST).reduce((sum, [, value]) => sum + value, 0);
  return (
    <Tile data-home-card="memory">
      <Figure text={total} label={t.memory}>
        {total === null && <p className="text-xs leading-4 text-dp-text-2">{running ? t.notMeasured : t.noneRuns}</p>}
      </Figure>
      <ShareBar parts={[...parts, { key: "rest", value: rest, tone: 4 }]} />
    </Tile>
  );
}

function WeekTile({ className }: { className?: string }) {
  const t = useMessages(homeMessages).figures;
  const limits = usePlanLimits();
  const now = Date.now();
  const week = limits?.sevenDay ? currentLimit(limits.sevenDay, now) : null;
  const used = week ? Math.round(week.usedPercent) : null;
  return (
    <Tile data-home-card="week" className={className}>
      <Figure text={used === null ? null : `${used} %`} label={t.week}>
        {used === null ? (
          <p className="text-xs leading-4 text-dp-text-2">{t.weekUnknown}</p>
        ) : (
          week!.resetsAt !== null && (
            <p className="text-xs leading-4 text-dp-text-2">
              <Figures text={t.resets(formatClock(week!.resetsAt, now))} />
            </p>
          )
        )}
      </Figure>
      <ShareBar
        parts={
          used === null
            ? []
            : [
                { key: "used", value: used, tone: 0 },
                { key: "left", value: Math.max(0, 100 - used), tone: 4 },
              ]
        }
      />
    </Tile>
  );
}

/** The figures: all three while agents run; else only the week, once it is known. A quiet Home says nothing. */
export function FigureTiles({ view }: { view: HomeView }) {
  const t = useMessages(homeMessages).figures;
  const { total, liveCount } = view;
  const running = liveCount > 0;
  return (
    <div className="grid grid-cols-2 gap-4">
      {running && (
        <>
          <Tile data-home-card="live-figure">
            <Figure text={String(liveCount)} label={t.live(liveCount)} />
            <ShareBar
              parts={[
                { key: "waiting", value: total.waiting, tone: "wait" },
                { key: "working", value: total.working, tone: 0 },
                { key: "ready", value: total.ready, tone: 3 },
              ]}
            />
          </Tile>
          <MemoryTile running={running} />
        </>
      )}
      <WeekTile className="col-span-2" />
    </div>
  );
}

export function LiveAgentsCard({ view, now }: { view: HomeView; now: number }) {
  const t = useMessages(homeMessages).liveList;
  const open = (projectId: string) =>
    void projectsStore
      .getState()
      .open(projectId)
      .catch((error: unknown) => toastError(messages(homeMessages).card.openFailed, { error }));
  return (
    <SectionCard data-home-card="live-agents" title={t.title} count={view.liveCount}>
      <SectionRows>
        {view.live.map((agent) => (
          <GoRow key={agent.id} data-agent={agent.id} onClick={() => go(agent)}>
            <Who agent={agent} />
            <span className="ml-auto flex shrink-0 items-baseline gap-1.5 text-xs whitespace-nowrap text-dp-text-2">
              <span className={wordInk(agent.tone)}>{agent.label}</span>
              {agent.since !== undefined && <span>
                  <Figures text={formatDuration(now - agent.since)} />
                </span>}
            </span>
          </GoRow>
        ))}
        {view.unread.map((unread) => (
          <GoRow key={unread.projectId} data-unread={unread.projectId} onClick={() => open(unread.projectId)} className="text-xs text-dp-text-2">
            <Figures text={t.more(unread.count, unread.projectName)} />
          </GoRow>
        ))}
      </SectionRows>
    </SectionCard>
  );
}
