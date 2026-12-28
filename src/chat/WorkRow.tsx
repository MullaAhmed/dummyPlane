import { memo, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronRight, FilePen, FileText, Globe, Loader2, Search, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";
import { Figures } from "@/components/Figures";
import type { FeedRow } from "@/engine/feed";
import type { ChatTool } from "@/engine/reducer";
import type { StepDetail } from "@/engine/toolResult";
import { useMessages } from "@/i18n";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useSought } from "./find/sought";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";
import { StepDetailView } from "./StepDetailView";
import { ChatFolder, stepRuns, stepStopped, stepWords, workSummary, type StepKind } from "./stepWords";

type Work = Extract<FeedRow, { kind: "work" }>;

const ICONS: Record<StepKind, LucideIcon> = { run: SquareTerminal, edit: FilePen, read: FileText, search: Search, web: Globe, tool: Wrench };

const ROW =
  "group/step flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs text-dp-text-2 outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70";
const PRESSED = "transition-[background-color,color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text";

/**
 * What the agent did between two messages: what is over in one line, "Edited 2 files, ran 3 commands", that opens on its
 * steps, and under it, while the run works, the step under way alone. What the person opened stays open, whatever the
 * run does next. `waits`: the agent waits for the person, so nothing says that it thinks. `failed`: the ids of its steps that ended badly, one a line.
 */
export const WorkRow = memo(function WorkRow({ row, waits = false, failed, openStep }: { row: Work; waits?: boolean; failed: string; openStep: ChatActions["openStep"] }) {
  const t = useMessages(chatMessages).work;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const sought = useSought(useMemo(() => row.steps.map((step) => step.id), [row.steps]));
  useEffect(() => {
    if (sought) setOpen(true);
  }, [sought]);
  if (row.steps.length === 0) {
    return row.live && !waits ? (
      <div data-work="thinking">
        <Thinking />
      </div>
    ) : null;
  }
  const over = row.steps.filter((step) => !stepRuns(step));
  const under = row.steps.filter(stepRuns);
  const bad = new Set(failed === "" ? [] : failed.split("\n"));
  const failures = bad.size;
  // Open, all of them stand in their order; else the ones under way alone.
  const shown = open ? row.steps : under;
  const files = over.some((step) => step.type === "file_change") ? row.files : 0;
  return (
    <div data-work={row.live ? "live" : "done"} className="-mx-1.5 min-w-0">
      {over.length > 0 && (
        <button type="button" aria-expanded={open} aria-controls={shown.length > 0 ? listId : undefined} onClick={() => setOpen(!open)} className={cn(ROW, PRESSED)}>
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-3 transition-[rotate] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
          <span className="min-w-0 truncate">
            <Figures text={workSummary(over, files)} />
          </span>
          {failures > 0 && (
            <span className="shrink-0 text-dp-danger">
              <Figures text={t.failed(failures)} />
            </span>
          )}
          {row.ms !== null && (
            <span className="ml-auto shrink-0">
              <Figures text={formatDuration(row.ms)} />
            </span>
          )}
        </button>
      )}
      {shown.length > 0 && (
        <ul id={listId} aria-label={t.label} className={cn("flex min-w-0 flex-col", open && "ml-2 border-l border-dp-line pl-2")}>
          {shown.map((step) => (
            <StepRow key={step.id} step={step} failed={bad.has(step.id)} sought={sought?.id === step.id} openStep={openStep} onOpen={() => setOpen(true)} />
          ))}
        </ul>
      )}
      {/* Between two steps the agent thinks: the line the next step takes is kept, so nothing jumps. */}
      {row.live && !waits && under.length === 0 && <Thinking />}
    </div>
  );
});

function Thinking() {
  const t = useMessages(chatMessages).work;
  return (
    <p className="flex min-h-7 items-center gap-2 px-1.5 text-xs text-dp-text-2">
      <Loader2 aria-hidden className="size-3.5 shrink-0 dp-turning" />
      {t.thinking}
    </p>
  );
}

type Opened = { state: "shut" } | { state: "reading" } | { state: "open"; detail: StepDetail | null } | { state: "unreadable" };

/** One step: its icon, what it did, to what; opened, what there is to see in it, read when it is asked for. */
/** `sought`: find stands at it, and its line is shown whole. */
export function StepRow({ step, failed, sought = false, openStep, onOpen }: { step: ChatTool; failed: boolean; sought?: boolean; openStep: ChatActions["openStep"]; onOpen?: () => void }) {
  const t = useMessages(chatMessages).step;
  const [opened, setOpened] = useState<Opened>({ state: "shut" });
  // The answer of an earlier opening, or of a row that left, is not drawn.
  const asked = useRef(0);
  useEffect(() => () => void (asked.current = -1), []);
  const words = stepWords(step, useContext(ChatFolder));
  const runs = stepRuns(step);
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
        {runs ? <Loader2 aria-hidden className="size-3.5 shrink-0 dp-turning" /> : <Icon aria-hidden className="size-3.5 shrink-0 text-dp-text-3" />}
        <span data-find={step.id} className="flex min-w-0 items-center gap-2">
          {words.verb && <span className="shrink-0">{words.verb}</span>}{" "}
          <span className={cn("min-w-0", sought ? "py-1 break-words" : "truncate", words.code ? "font-mono text-dp-text" : "text-dp-text-2")}>{words.target}</span>
        </span>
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
