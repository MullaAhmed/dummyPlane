import { useEffect, useId, useMemo, useState, type ComponentType } from "react";
import { ChevronRight, Lightbulb, NotebookText, ScrollText } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { useMessages } from "@/i18n";
import { getSetting } from "@/ipc/db";
import { logError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { notesAll } from "@/notes/ipc";
import { GROUP_HEADING, SETTING_HINT } from "@/settings/parts";
import { FactText } from "./FactText";
import { aboutOf, dayOf, launchNames, launchReads, subjectsOf } from "./facts";
import { globalInstructions, LAUNCH_INSTRUCTIONS_CHARS, memoryInstructions, memoryLearned, type Fact } from "./ipc";
import { showMemoryView, useMemoryUi, type MemoryView } from "./memoryStore";
import { memoryMessages } from "./messages";

/** What the overview reads; a part that could not be read is null, its row says so, and `failure` holds the first error. */
interface Summary {
  instructions: { project: number; global: number } | null;
  facts: Fact[] | null;
  notes: number | null;
  seen: string | null;
  failure?: unknown;
}

const chars = (text: string) => [...text.trim()].length;

async function readSummary(projectId: string): Promise<Summary> {
  const [project, global, learned, notes, seen] = await Promise.allSettled([
    memoryInstructions(projectId),
    globalInstructions(),
    memoryLearned(projectId),
    notesAll(projectId),
    getSetting<unknown>(`memory.seen.${projectId}`),
  ]);
  const failures = [project, global, learned, notes].flatMap((read) => (read.status === "rejected" ? [read.reason as unknown] : []));
  for (const reason of failures) logError("memory overview read", reason);
  return {
    failure: failures[0],
    instructions: project.status === "fulfilled" && global.status === "fulfilled" ? { project: chars(project.value?.text ?? ""), global: chars(global.value) } : null,
    facts: learned.status === "fulfilled" ? learned.value.facts : null,
    notes: notes.status === "fulfilled" ? notes.value.notes.length : null,
    seen: seen.status === "fulfilled" && typeof seen.value === "string" ? seen.value : null,
  };
}

interface RowProps {
  view: MemoryView;
  icon: ComponentType<{ className?: string }>;
  title: string;
  what: string;
  /** The row's figures, said in words; the second line in the quieter ink. */
  figure: string;
  detail?: string;
  /** The second line in the text's ink: something to act on (instructions cut at launch). */
  loud?: boolean;
}

/** One part of the memory: what it holds and how much, and the way into it. */
function Row({ view, icon: Icon, title, what, figure, detail, loud = false }: RowProps) {
  const t = useMessages(memoryMessages).overview;
  return (
    <li>
      <button
        type="button"
        data-overview-row={view}
        aria-label={t.open(title)}
        onClick={() => showMemoryView(view)}
        className="group/row flex w-full items-center gap-3 px-4 py-3 text-left transition-[background-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) first:rounded-t-lg last:rounded-b-lg hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset"
      >
        <Icon aria-hidden className="size-4 shrink-0 text-dp-text-2" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-(length:--text-ui) leading-5 text-dp-text">{title}</span>
          <span className="truncate text-xs text-dp-text-3">{what}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-xs leading-5 text-dp-text-2">
            <Figures text={figure} />
          </span>
          {detail && (
            <span className={cn("text-xs", loud ? "text-dp-text" : "text-dp-text-3")}>
              <Figures text={detail} />
            </span>
          )}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-dp-text-3 transition-[color] duration-(--dp-dur-fast) ease-(--dp-ease-out) group-hover/row:text-dp-text-2" />
      </button>
    </li>
  );
}

/**
 * The memory at a glance (docs/design/memory-panel.md): what a new agent of the project starts with, said in one
 * sentence; each part (instructions, learned, notes) with what it holds and the way into it; and the facts a launch
 * reads, as the agent gets them. Nothing is edited here.
 */
export function OverviewView({ projectId }: { projectId: string }) {
  const t = useMessages(memoryMessages);
  const o = t.overview;
  const revision = useMemoryUi((s) => s.revision);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let gone = false;
    void readSummary(projectId).then((read) => {
      if (!gone) setSummary(read);
    });
    return () => {
      gone = true;
    };
  }, [projectId, revision, tries]);

  const facts = useMemo(() => summary?.facts ?? [], [summary]);
  const launch = useMemo(() => launchNames(facts), [facts]);
  const subjects = useMemo(() => subjectsOf(facts), [facts]);
  const launchId = useId();

  if (summary === null) return <EmptyState grace>{o.reading}</EmptyState>;

  const instructions = summary.instructions;
  const used = instructions ? instructions.project + instructions.global : 0;
  const reads = instructions ? launchReads(instructions.global, instructions.project) : null;
  const cut = instructions !== null && reads !== null && reads.global + reads.project < used;
  const seen = summary.seen;
  const fresh = seen === null ? 0 : facts.filter((fact) => fact.at > seen).length;
  const atLaunch = facts.filter((fact) => launch.has(fact.name));

  return (
    <div data-memory-overview className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
      {/* Where the tab is wide, the parts on the left and what a launch reads on the right: nothing left blank. */}
      <div className="mx-auto grid w-full max-w-6xl content-start gap-8 px-6 py-5 @4xl:grid-cols-2 @4xl:gap-10">
        <div className="flex min-w-0 flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-medium text-dp-text">{o.title}</h3>
            <p className={cn(SETTING_HINT, "max-w-[65ch]")}>{o.lead(launch.size, facts.length)}</p>
          </div>
          {(instructions === null || summary.facts === null || summary.notes === null) && (
            <InlineProblem place="row" title={o.readFailed} next={o.readNext} error={summary.failure} action={{ label: o.retry, onClick: () => setTries((n) => n + 1) }} />
          )}
          <ul className="divide-y divide-dp-line rounded-lg border border-dp-line">
            <Row
              view="instructions"
              icon={ScrollText}
              title={t.views.instructions}
              what={o.instructions.what}
              figure={instructions === null ? o.notRead : used === 0 ? o.instructions.none : cut ? o.instructions.overFigure(used) : o.instructions.figure(used, LAUNCH_INSTRUCTIONS_CHARS)}
              detail={cut ? o.instructions.over(LAUNCH_INSTRUCTIONS_CHARS) : undefined}
              loud={cut}
            />
            <Row
              view="learned"
              icon={Lightbulb}
              title={t.views.learned}
              what={o.learned.what}
              figure={summary.facts === null ? o.notRead : facts.length === 0 ? o.learned.none : o.learned.figure(facts.length, subjects.length)}
              detail={facts.length === 0 ? undefined : [o.learned.launch(launch.size), fresh > 0 ? o.learned.fresh(fresh) : ""].filter(Boolean).join(" · ")}
            />
            <Row
              view="notes"
              icon={NotebookText}
              title={t.views.notes}
              what={o.notes.what}
              figure={summary.notes === null ? o.notRead : summary.notes === 0 ? o.notes.none : o.notes.figure(summary.notes)}
            />
          </ul>
        </div>
        <section data-overview-launch aria-labelledby={launchId} className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 id={launchId} className={GROUP_HEADING}>
              {o.launchTitle}
              {summary.facts !== null && <span className="ml-2 font-mono text-xs font-normal tabular-nums text-dp-text-3">{atLaunch.length}</span>}
            </h3>
            <p className="text-xs text-dp-text-3">{o.launchRule}</p>
          </div>
          {atLaunch.length === 0 ? (
            <p className="text-xs text-dp-text-3">{summary.facts === null ? o.notRead : o.launchNone}</p>
          ) : (
            // The facts an agent gets, the newest first, two lines each: Learned shows them whole.
            <ol className="divide-y divide-dp-line rounded-lg border border-dp-line">
              {atLaunch.map((fact) => (
                <li key={fact.name} data-launch-fact={fact.name} className="flex min-w-0 flex-col gap-1 px-4 py-3">
                  <p className="line-clamp-2 text-(length:--text-ui) leading-5 text-pretty break-words">
                    <FactText text={fact.text} />
                  </p>
                  <p className="truncate text-xs leading-4 text-dp-text-3">{[aboutOf(fact.about), fact.by, dayOf(fact.at)].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
