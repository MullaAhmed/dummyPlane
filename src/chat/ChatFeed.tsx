import { memo } from "react";
import { Check, ShieldQuestion } from "lucide-react";
import { STEP_COLOR } from "@/canvas/overlay/timeline";
import { Figures } from "@/components/Figures";
import { STEP_LOOK } from "@/components/marks";
import { Button } from "@/components/ui/button";
import type { FeedAgent, FeedRow } from "@/engine/feed";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { StatusDot, type DotState } from "@/nodes/terminal/StatusDot";
import type { StepState } from "@/nodes/steps";
import { Markdown } from "@/openui/plainParts";
import { chatMessages } from "./messages";
import type { ChatActions, ChatShown } from "./shown";
import { WorkRow } from "./WorkRow";

type Of<K extends FeedRow["kind"]> = Extract<FeedRow, { kind: K }>;

/** The conversation's rows, in the engine's order. A row whose object did not change is not drawn again (`feedOf` keeps it). */
export function ChatFeed(props: Pick<ChatShown, "rows" | "outcomeOf" | "stepFailed"> & Pick<ChatActions, "openStep" | "sendAgain" | "discard">) {
  const { rows, outcomeOf, stepFailed, openStep, sendAgain, discard } = props;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {rows.map((row) => {
        // A request's end and a step's failure are not in the row: the two kinds that read them are drawn with the list.
        if (row.kind === "request") return <RequestRow key={row.id} row={row} outcome={outcomeOf(row.entry.requestId)} />;
        if (row.kind === "work") return <WorkRow key={row.id} row={row} stepFailed={stepFailed} openStep={openStep} />;
        if (row.kind === "message" && row.entry.unsent) return <UnsentRow key={row.id} row={row} sendAgain={sendAgain} discard={discard} />;
        return <StillRow key={row.id} row={row} />;
      })}
    </div>
  );
}

const StillRow = memo(function StillRow({ row }: { row: Exclude<FeedRow, { kind: "request" | "work" }> }) {
  if (row.kind === "message") return <MessageRow row={row} />;
  if (row.kind === "agents") return <AgentsRow agents={row.agents} />;
  if (row.kind === "plan") return <PlanRow row={row} />;
  return <p className="text-xs break-words text-dp-text-3">{row.entry.text}</p>;
});

/** What the person wrote, to the right, in a card; what the agent says is the page itself. */
const MINE = "ml-auto max-w-[85%] rounded-lg border bg-dp-card px-3 py-2 text-(length:--text-ui) leading-5 break-words whitespace-pre-wrap select-text";

function MessageRow({ row }: { row: Of<"message"> }) {
  const { role, text, pending } = row.entry;
  if (role === "assistant") return <Markdown text={text} reading className="leading-5 text-dp-text select-text" />;
  return (
    <div data-chat-user="" className={cn(MINE, "border-dp-line", pending ? "text-dp-text-2" : "text-dp-text")}>
      {text}
    </div>
  );
}

/** A message of the person's that did not reach the engine: it stays where it was written until it is sent again or dropped. */
function UnsentRow({ row, sendAgain, discard }: { row: Of<"message"> } & Pick<ChatActions, "sendAgain" | "discard">) {
  const t = useMessages(chatMessages).unsent;
  return (
    <div data-chat-unsent="" className="flex min-w-0 flex-col">
      <div data-chat-user="" className={cn(MINE, "border-dp-danger text-dp-text")}>
        {row.entry.text}
      </div>
      <div className="mt-1 ml-auto flex items-center gap-1 text-xs">
        <span className="px-1 text-dp-danger">{t.label}</span>
        <Button type="button" size="xs" variant="outline" onClick={() => sendAgain(row.entry.id)}>
          {t.again}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => discard(row.entry.id)}>
          {t.drop}
        </Button>
      </div>
    </div>
  );
}

const AGENT_DOT: Record<FeedAgent["status"], DotState> = { running: "working", done: "done", failed: "error" };

function AgentsRow({ agents }: { agents: readonly FeedAgent[] }) {
  const t = useMessages(chatMessages).agents;
  return (
    <ul aria-label={t.label} data-chat-agents="" className="flex flex-col divide-y divide-dp-line rounded-lg border border-dp-line">
      {agents.map((agent) => (
        <li key={agent.id} className="flex min-h-9 min-w-0 items-center gap-2 px-3 py-1.5 text-(length:--text-ui)">
          <StatusDot state={AGENT_DOT[agent.status]} />
          <span title={agent.title} className="min-w-0 truncate text-dp-text">
            {agent.title || t.untitled}
          </span>
          <span className={cn("ml-auto shrink-0 text-xs", agent.status === "failed" ? "text-dp-danger" : "text-dp-text-2")}>{t[agent.status]}</span>
        </li>
      ))}
    </ul>
  );
}

const PLAN_STATE: Record<Of<"plan">["steps"][number]["state"], StepState> = { todo: "a_venir", doing: "en_cours", done: "fait" };

/** The agent's plan, with the marks its steps have under its terminal. */
function PlanRow({ row }: { row: Of<"plan"> }) {
  const t = useMessages(chatMessages).plan;
  const done = row.steps.filter((step) => step.state === "done").length;
  return (
    <section aria-label={t.label} data-chat-plan="" className="rounded-lg border border-dp-line px-3 py-2">
      <p className="flex items-baseline gap-2 text-xs text-dp-text-2">
        {t.label}
        <span className="ml-auto">
          <Figures text={t.progress(done, row.steps.length)} />
        </span>
      </p>
      <ol className="mt-1 flex flex-col">
        {row.steps.map((step, i) => (
          <li key={i} className={cn("flex min-h-6 min-w-0 items-center gap-2 text-(length:--text-ui)", step.state === "doing" ? "text-dp-text" : "text-dp-text-2")}>
            <StepMark state={PLAN_STATE[step.state]} />
            <span className="min-w-0 break-words">{step.title}</span>
            <span className="sr-only">{t[step.state]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A step's mark, as the frieze under an agent draws it; done reads as a check here, where each step has its own line. */
export function StepMark({ state }: { state: StepState }) {
  return (
    <span aria-hidden className="grid w-3.5 shrink-0 place-items-center" style={{ color: STEP_COLOR[state] }}>
      {state === "fait" ? <Check className="size-3.5" /> : <span className={STEP_LOOK[state]} />}
    </span>
  );
}

/** What the agent asked, where it asked, and how it ended; while it waits, its card stands over the message field. */
function RequestRow({ row, outcome }: { row: Of<"request">; outcome: ReturnType<ChatShown["outcomeOf"]> }) {
  const t = useMessages(chatMessages).request;
  const { requestKind, prompt } = row.entry;
  const what = requestKind === "command" ? t.command : requestKind === "file-change" ? t.fileChange : t.other;
  return (
    <div data-chat-request={outcome} title={prompt} className="flex min-h-7 min-w-0 items-center gap-2 text-xs text-dp-text-2">
      <ShieldQuestion aria-hidden className="size-3.5 shrink-0 text-dp-text-3" />
      <span className="shrink-0">{what}</span>
      {prompt && <code className="min-w-0 truncate font-mono text-dp-text">{prompt.split(/\r?\n/, 1)[0]}</code>}
      <span className={cn("ml-auto shrink-0", outcome === "waiting" ? "text-dp-wait" : "text-dp-text-3")}>{t[outcome]}</span>
    </div>
  );
}
