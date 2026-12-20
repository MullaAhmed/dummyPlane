import { memo, useContext, useEffect, useId, useRef, useState } from "react";
import { ChevronRight, FilePen, FileText, Globe, Loader2, MessageSquareText, Search, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";
import { Figures } from "@/components/Figures";
import type { FeedRow } from "@/engine/feed";
import type { ChatTool } from "@/engine/reducer";
import type { StepDetail } from "@/engine/toolResult";
import { useMessages } from "@/i18n";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";
import { StepDetailView } from "./StepDetailView";
import { ChatFolder, stepRuns, stepStopped, stepWords, workSummary, type StepKind } from "./stepWords";

type Work = Extract<FeedRow, { kind: "work" }>;

const ICONS: Record<StepKind, LucideIcon> = { run: SquareTerminal, edit: FilePen, read: FileText, search: Search, web: Globe, say: MessageSquareText, tool: Wrench };

/** How many of the newest steps a run at work keeps in sight; the earlier ones are a click away. */
export const LIVE_STEPS = 4;

const ROW =
  "group/step flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs text-dp-text-2 outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70";
const PRESSED = "transition-[background-color,color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text";

/**
 * What the agent did between two messages. Once the run is over it is one line, "Edited 2 files, ran 3 commands", that
 * opens on its steps; while it works its newest steps are in sight, the one under way last. What the person opened or
 * closed stays so, whatever the run does next. `failed`: the ids of its steps that ended badly, one a line.
 */
export const WorkRow = memo(function WorkRow({ row, failed, openStep }: { row: Work; failed: string; openStep: ChatActions["openStep"] }) {
  const t = useMessages(chatMessages).work;
  const [chosen, setChosen] = useState<boolean | null>(null);
  /** The first step in sight once the person opened one: from then on none slips away under "earlier steps". */
  const [from, setFrom] = useState<number | null>(null);
  const listId = useId();
  if (row.steps.length === 0) {
    return row.live ? (
      <p data-work="thinking" className="flex min-h-7 items-center gap-2 px-1.5 text-xs text-dp-text-2">
        <Loader2 aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" />
        {t.thinking}
      </p>
    ) : null;
  }
  const open = chosen ?? row.live;
  const bad = new Set(failed === "" ? [] : failed.split("\n"));
  const failures = bad.size;
  // One step is not worth a line that says it is hidden.
  const past = row.steps.length - LIVE_STEPS;
  const hidden = row.live ? (from ?? (past > 1 ? past : 0)) : 0;
  // What is being read stays in sight, the run's end included.
  const keep = (first: number) => {
    setFrom(first);
    setChosen(true);
  };
  const shown = row.steps.slice(hidden);
  return (
    <div data-work={row.live ? "live" : "done"} className="-mx-1.5 min-w-0">
      {!row.live && (
        <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setChosen(!open)} className={cn(ROW, PRESSED)}>
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-3 transition-[rotate] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
          <span className="min-w-0 truncate">
            <Figures text={workSummary(row.steps, row.files)} />
          </span>
          {failures > 0 && (
            <span className="shrink-0 text-dp-danger">
              <Figures text={t.failed(failures)} />
            </span>
          )}
          {row.ms !== null && (
            <span className="ml-auto shrink-0 text-dp-text-3">
              <Figures text={formatDuration(row.ms)} />
            </span>
          )}
        </button>
      )}
      {hidden > 0 && (
        <button type="button" onClick={() => keep(0)} className={cn(ROW, PRESSED)}>
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-dp-text-3" />
          <Figures text={t.earlier(hidden)} />
        </button>
      )}
      {open && (
        <ul id={listId} aria-label={t.label} className={cn("flex min-w-0 flex-col", !row.live && "ml-2 border-l border-dp-line pl-2")}>
          {shown.map((step) => (
            <StepRow key={step.id} step={step} failed={bad.has(step.id)} openStep={openStep} onOpen={row.live ? () => keep(hidden) : undefined} />
          ))}
        </ul>
      )}
    </div>
  );
});

type Opened = { state: "shut" } | { state: "reading" } | { state: "open"; detail: StepDetail | null } | { state: "unreadable" };

/** One step: its icon, what it did, to what; opened, what there is to see in it, read when it is asked for. */
export function StepRow({ step, failed, openStep, onOpen }: { step: ChatTool; failed: boolean; openStep: ChatActions["openStep"]; onOpen?: () => void }) {
  const t = useMessages(chatMessages).step;
  const [opened, setOpened] = useState<Opened>({ state: "shut" });
  // The answer of an earlier opening, or of a row that left, is not drawn.
  const asked = useRef(0);
  useEffect(() => () => void (asked.current = -1), []);
  const words = stepWords(step, useContext(ChatFolder));
  const runs = stepRuns(step);
  if (words.kind === "say") {
    return (
      <li data-chat-tool={step.type} className="min-w-0 px-1.5 py-1 text-(length:--text-ui) leading-5 break-words whitespace-pre-wrap text-dp-text-2">
        {step.title}
      </li>
    );
  }
  const Icon = ICONS[words.kind];
  const toggle = () => {
    if (opened.state !== "shut") {
      asked.current += 1;
      setOpened({ state: "shut" });
      return;
    }
    onOpen?.();
    const mine = (asked.current += 1);
    setOpened({ state: "reading" });
    openStep(step.id).then(
      (detail) => asked.current === mine && setOpened({ state: "open", detail }),
      () => asked.current === mine && setOpened({ state: "unreadable" }),
    );
  };
  const said = opened.state === "reading" ? t.loading : opened.state === "unreadable" ? t.unreadable : opened.state === "open" && !opened.detail ? t.nothing : null;
  return (
    <li data-chat-tool={step.type} data-failed={failed || undefined} className="min-w-0">
      <button type="button" aria-expanded={opened.state !== "shut"} title={step.fileName ?? step.input} onClick={toggle} className={cn(ROW, PRESSED)}>
        {runs ? <Loader2 aria-hidden className="size-3.5 shrink-0 motion-safe:animate-spin" /> : <Icon aria-hidden className="size-3.5 shrink-0 text-dp-text-3" />}
        {words.verb && <span className="shrink-0">{words.verb}</span>}
        <span className={cn("min-w-0 truncate", words.code ? "font-mono text-dp-text" : "text-dp-text-2")}>{words.target}</span>
        {failed && <span className="ml-auto shrink-0 text-dp-danger">{t.failed}</span>}
        {!failed && stepStopped(step) && <span className="ml-auto shrink-0 text-dp-text-3">{t.stopped}</span>}
      </button>
      {said && (
        <p role="status" className="py-1 pl-7 text-xs text-dp-text-2">
          {said}
        </p>
      )}
      {opened.state === "open" && opened.detail && <StepDetailView detail={opened.detail} className="mt-0.5 mr-1.5 mb-1.5 ml-7" />}
    </li>
  );
}
