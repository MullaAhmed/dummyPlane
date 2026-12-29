import { createContext, memo, useContext, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { EARLIER_LINE, openEarlier } from "@/engine/earlierConversation";
import { engineMessages } from "@/engine/messages";
import { Check, ChevronRight, History, Info, ShieldQuestion, SquareTerminal, Undo2 } from "lucide-react";
import { STEP_COLOR } from "@/canvas/overlay/timeline";
import { Figures } from "@/components/Figures";
import { STEP_LOOK } from "@/components/marks";
import { Button } from "@/components/ui/button";
import type { FeedAgent, FeedRow } from "@/engine/feed";
import { agentMarks, whoSent } from "@/engine/together/sender";
import { visitParts, VISIT_NOTICE } from "@/engine/visits";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { StatusDot, type DotState } from "@/nodes/terminal/StatusDot";
import type { StepState } from "@/nodes/steps";
import { CopyButton } from "@/openui/CopyButton";
import { Markdown } from "@/openui/plainParts";
import { HintedButton } from "@/shell/buttons";
import type { Block } from "./blocks";
import { RunFailure } from "./ErrorWords";
import { NamedFiles, picturesOf, SentFiles } from "./FileChips";
import { chatMessages } from "./messages";
import type { ChatActions, ChatShown, LiveWords } from "./shown";
import { underTurns } from "./TurnRow";
import { CARD_TIME, ChatMarks, NoticeRow, SenderRow, timeOf } from "./SenderRow";
import { RefText } from "./RefText";
import { useSought } from "./find/sought";
import { WorkRow } from "./WorkRow";

type Of<K extends FeedRow["kind"]> = Extract<FeedRow, { kind: K }>;

/** What a conversation with nobody's words coming in follows: a story's, a test's. */
const NO_WORDS: LiveWords = { subscribe: () => () => undefined, of: () => undefined };
const Words = createContext(NO_WORDS);

/** The ids of the steps that ended badly, in one string: the same one as long as none changes, so its row is not drawn again. */
const failedIn = (steps: readonly { id: string }[], stepFailed: ChatShown["stepFailed"]) =>
  steps
    .filter((step) => stepFailed(step.id))
    .map((step) => step.id)
    .join("\n");

/**
 * Each block is laid out and painted by itself (`contain`): words that stream into the last one leave the thousands of
 * rows above it alone. Never `content-visibility`, which skips more: Chrome then leaves what is out of sight out of the
 * accessibility tree, and a screen reader finds the rows on screen alone. A block is cut at its box: the box reaches over
 * the list's margins and half the gap on each side, so the focus ring of what it holds is drawn whole.
 */
const BLOCK_BOX = "-mx-3 -my-1.5 flex min-w-0 flex-col gap-3 px-3 py-1.5 [contain:layout_paint_style]";

/** About how tall a row is (px): the room kept for those still to come. Measured in a card and in the chat view. */
function heightOf(row: FeedRow): number {
  switch (row.kind) {
    case "message":
      if (row.entry.by === "agent") return 42 + 20 * Math.min(Math.ceil(row.entry.text.length / 72), 7);
      return row.entry.role === "user" ? 30 + 20 * Math.ceil(row.entry.text.length / 61) : 18 + Math.round(row.entry.text.length * 0.29);
    case "work":
      return row.live && row.steps.length > 0 ? 56 : 28;
    case "agents":
      return 36 * row.agents.length;
    case "plan":
      return 36 + 24 * row.steps.length;
    case "proposal":
      return 40 + Math.round(row.markdown.length * 0.5);
    case "request":
      return 28;
    case "notice":
      return row.entry.type === "error" ? 98 : 16;
    default:
      return 16;
  }
}

/** With the gap between the rows, half of it above and under the block (`BLOCK_BOX`). */
const sizeOf = (rows: readonly FeedRow[]) => rows.reduce((sum, row) => sum + heightOf(row) + 12, 0);

/**
 * The conversation's rows, in the engine's order, in blocks (`./blocks.ts`); the first `undrawn` of them are still to
 * come, and only their room is kept. A row whose object did not change is not drawn again (`feedOf` keeps it): what it
 * reads beside that object (a request's end, the steps that failed) is handed to it as plain words.
 */
export const ChatFeed = memo(function ChatFeed(
  props: { blocks: readonly Block[]; undrawn: number; asked?: string; waits?: boolean } & Pick<ChatShown, "words" | "outcomeOf" | "stepFailed" | "canGoBack" | "turnLines"> & Pick<ChatActions, "openStep" | "sendAgain" | "discard" | "goBack" | "openTurn">,
) {
  const { blocks, undrawn, asked, waits = false, words = NO_WORDS, outcomeOf, stepFailed, canGoBack, openStep, sendAgain, discard, goBack, turnLines, openTurn } = props;
  // The chat's agents in the order they first spoke: each its own mark (`agentMarks`).
  const marks = useMemo(
    () =>
      agentMarks(
        blocks.flatMap((block) =>
          block.rows.flatMap((row) => {
            if (row.kind !== "message" || row.entry.role !== "user" || (!row.entry.by && !row.entry.origin)) return [];
            const { sender } = whoSent(row.entry);
            return sender?.from === "agent" ? [sender.name] : [];
          }),
        ),
      ),
    [blocks],
  );
  return (
    <ChatMarks value={marks}>
    <Words value={words}>
      <div className="flex min-w-0 flex-col gap-3">
        {undrawn > 0 && <div aria-hidden className="-my-1.5 shrink-0" style={{ height: blocks.slice(0, undrawn).reduce((sum, block) => sum + sizeOf(block.rows), 0) }} />}
        {blocks.slice(undrawn).map((block) => (
          <div key={block.id} data-feed-block="" className={BLOCK_BOX}>
            {block.rows.map((row) => {
              if (row.kind === "request") return <RequestRow key={row.id} row={row} outcome={outcomeOf(row.entry.requestId)} pinned={row.entry.requestId === asked} />;
              if (row.kind === "work") return <WorkRow key={row.id} row={row} waits={row.live && waits} failed={failedIn(row.steps, stepFailed)} openStep={openStep} />;
              if (row.kind === "message" && (row.entry.unsent || row.entry.waits)) return <UnsentRow key={row.id} row={row} sendAgain={sendAgain} discard={discard} />;
              return <StillRow key={row.id} row={row} goBack={row.kind === "message" && canGoBack(row.id) ? goBack : undefined} />;
            }).map(underTurns(block.rows, turnLines, openTurn))}
          </div>
        ))}
      </div>
    </Words>
    </ChatMarks>
  );
});

const StillRow = memo(function StillRow({ row, goBack }: { row: Exclude<FeedRow, { kind: "request" | "work" }>; goBack?: ChatActions["goBack"] }) {
  if (row.kind === "message") return row.entry.role === "assistant" ? <ReplyRow entry={row.entry} /> : <MessageRow row={row} goBack={goBack} />;
  if (row.kind === "agents") return <AgentsRow agents={row.agents} />;
  if (row.kind === "plan") return <PlanRow row={row} />;
  if (row.kind === "proposal") return <ProposalRow id={row.id} markdown={row.markdown} />;
  if (row.entry.type === VISIT_NOTICE) return <VisitRow id={row.id} text={row.entry.text} />;
  // dummyPlane's own line about a step (Full auto let it through): its quiet line, never the agent's words.
  // The conversation before this one (`@/engine/earlierConversation`): the line leads to it.
  if (row.id.startsWith(EARLIER_LINE)) return <EarlierRow id={row.id} text={row.entry.text} />;
  if (row.entry.type === "full-auto") return <NoticeRow id={row.id} text={row.entry.text} />;
  if (row.entry.type === "error") return (
    <div data-find={row.id} className="min-w-0">
      <RunFailure error={row.entry.text} />
    </div>
  );
  // A line the engine wrote itself: marked and small, so it is not read as the agent's words.
  return (
    <p className="flex items-start gap-1.5 text-xs leading-4 text-dp-text-3">
      <Info aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span data-find={row.id} className="min-w-0 break-words">{row.entry.text}</span>
    </p>
  );
});

/** The chat turned to another conversation: one quiet line, with the way to the one before. */
function EarlierRow({ id, text }: { id: string; text: string }) {
  const t = useMessages(engineMessages).resume;
  return (
    <p data-find={id} className="flex items-start gap-1.5 text-xs leading-4 text-dp-text-3">
      <History aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0 break-words">
        {text}.{" "}
        <button type="button" className="rounded-sm text-dp-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-dp-accent" onClick={() => void openEarlier(id.slice(EARLIER_LINE.length))}>
          {t.earlier}
        </button>
      </span>
    </p>
  );
}

/** A stay in its terminal view (`@/engine/visits`): one marked line, what was said there folded under it. */
function VisitRow({ id, text }: { id: string; text: string }) {
  const { marker, said } = visitParts(text);
  const line = (
    <span className="flex min-w-0 items-start gap-1.5">
      <SquareTerminal aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0 break-words">{marker}</span>
    </span>
  );
  if (!said) return <p data-find={id} className="text-xs leading-4 text-dp-text-3">{line}</p>;
  return (
    <details data-find={id} className="group text-xs leading-4 text-dp-text-3">
      {/* A chevron says it opens: the transcript of the visit is folded under its line. */}
      <summary className="flex cursor-pointer list-none items-start gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-dp-accent">
        {line}
        <ChevronRight aria-hidden className="mt-0.5 size-3 shrink-0 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none group-open:rotate-90" />
      </summary>
      <div className="mt-1.5 ml-4.5 flex flex-col gap-1 break-words whitespace-pre-wrap select-text">
        {/* The person's lines (`> `) as theirs, the agent's replies as its words. */}
        {said.split("\n").map((one, i) => (one.startsWith("> ") ? <p key={i} className="text-dp-text">{one.slice(2)}</p> : <p key={i} className="text-dp-text-2">{one}</p>))}
      </div>
    </details>
  );
}

/**
 * A message opens a turn: more room above it than between what the turn holds, so a question stands with its answer and
 * not with the answer before. None above the conversation's first.
 */
const TURN = "mt-3 [[data-feed-block]:first-child>&:first-child]:mt-0";

/** An answer's blocks a little apart, and a heading nearer to what it heads than to what comes before it. */
const REPLY = "[&>div]:gap-2.5 [&_:is(h1,h2,h3,h4):not(:first-child)]:mt-2";

/** What the person wrote, to the right, in a filled bubble, as the page draws it; what the agent says is the page itself. */
const MINE = "ml-auto w-fit max-w-[80%] min-w-0 rounded-2xl bg-dp-accent-soft px-3 py-2 text-(length:--text-ui) leading-5 break-words whitespace-pre-wrap select-text";

/** What the agent says. While it writes, its words come to this row alone, the rest of the chat left as it is. */
function ReplyRow({ entry }: { entry: Of<"message">["entry"] }) {
  const words = useContext(Words);
  const live = useMemo(() => (entry.streaming ? { subscribe: words.subscribe, text: () => words.of(entry.id) ?? entry.text } : { subscribe: NO_WORDS.subscribe, text: () => entry.text }), [words, entry]);
  const text = useSyncExternalStore(live.subscribe, live.text);
  const t = useMessages(chatMessages).copy;
  return (
    <div data-find={entry.id} className="group/reply relative min-w-0">
      <Markdown text={text} reading className={cn("leading-5 text-dp-text select-text", REPLY)} />
      {/* Laid at the end of its last line, half in the gap under it: no reply is taller for it. */}
      {!entry.streaming && <CopyButton text={text} label={t.reply} className="absolute right-0 -bottom-1.5 opacity-0 group-hover/reply:opacity-100 focus-visible:opacity-100" />}
    </div>
  );
}

function MessageRow({ row, goBack }: { row: Of<"message">; goBack?: ChatActions["goBack"] }) {
  const { pending, files, named } = row.entry;
  const t = useMessages(chatMessages).back;
  const [asking, setAsking] = useState(false);
  const { stopped, you } = useMessages(chatMessages).sender;
  const time = timeOf(row.entry.createdAt);
  const { sender, note, text } = useMemo(() => whoSent(row.entry), [row.entry]);
  const said = sender ? (
    <SenderRow id={row.id} sender={sender} at={row.entry.createdAt} />
  ) : (
    // On the card its time is laid under the bubble, in the gap before what follows: that room is there, shown or not.
    <div data-chat-user="" className={cn("flex min-w-0 flex-1 flex-col items-end gap-1", time && "relative in-data-[chat]:mb-1.5")}>
      {/* What was sent with the words stands above them, as in the field it was written in: pictures as themselves. */}
      <SentFiles files={files} />
      <NamedFiles files={named} />
      {text && (
        <div data-find={row.id} className={cn(MINE, files && "rounded-tr-md", pending ? "text-dp-text-2" : "text-dp-text")}>
          <RefText text={text} pictures={picturesOf(files)} />
        </div>
      )}
      {time && (
        <span data-said-at="" className={cn("pe-1 text-xs text-dp-text-2 tabular-nums in-data-[chat]:absolute in-data-[chat]:top-full in-data-[chat]:right-0 in-data-[chat]:leading-3 in-data-[chat]:whitespace-nowrap", CARD_TIME)}>
          {you} · {time}
        </span>
      )}
    </div>
  );
  // dummyPlane's note goes before the message as its own line, written for the person, never inside the sender's words.
  const mine = note ? (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <NoticeRow id={`${row.id}:note`} text={note} short={stopped} />
      {said}
    </div>
  ) : (
    said
  );
  // Going back gives the words back to the field, as the person's to send again: only theirs are.
  if (!goBack || sender) return <div data-said="" className={cn(TURN, "group/said flex min-w-0")}>{mine}</div>;
  return (
    <div data-said="" className={cn(TURN, "group/said flex min-w-0 flex-col gap-1.5")}>
      <div className="flex min-w-0 items-start gap-1">
        {/* In sight under the pointer and on the keyboard: a button beside every message would be louder than the words. */}
        <HintedButton
          size="icon-xs"
          variant="ghost"
          aria-label={t.open}
          aria-expanded={asking}
          hint={t.open}
          hintSide="top"
          className="mt-1 ml-auto text-dp-text-2 opacity-0 group-hover/said:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
          onClick={() => setAsking(!asking)}
        >
          <Undo2 />
        </HintedButton>
        {mine}
      </div>
      {asking && <GoBack close={() => setAsking(false)} go={() => goBack(row.entry.id, text)} />}
    </div>
  );
}

/** Asked before the chat loses what came after a message: what goes, and what stays. */
function GoBack({ go, close }: { go: () => Promise<boolean>; close: () => void }) {
  const t = useMessages(chatMessages).back;
  const [going, setGoing] = useState(false);
  const confirm = () => {
    setGoing(true);
    // Done, the message itself is gone, and this with it.
    void go().then(
      (done) => {
        if (!done) close();
      },
      () => close(),
    );
  };
  return (
    <div data-chat-back="" role="group" aria-label={t.title} className="ml-auto max-w-[85%] rounded-lg border border-dp-line p-3">
      <p className="text-(length:--text-ui) font-medium text-dp-text">{t.title}</p>
      <p className="mt-0.5 text-(length:--text-ui) leading-5 text-dp-text-2">{t.what}</p>
      <div className="mt-2 flex gap-2">
        <Button type="button" size="sm" disabled={going} onClick={confirm}>
          {t.confirm}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={going} onClick={close}>
          {t.cancel}
        </Button>
      </div>
    </div>
  );
}

/**
 * A message of the person's that did not reach the engine: it stays where it was written until it is sent again or
 * dropped. One sent while the engine starts goes by itself, and can be dropped until then.
 */
function UnsentRow({ row, sendAgain, discard }: { row: Of<"message"> } & Pick<ChatActions, "sendAgain" | "discard">) {
  const t = useMessages(chatMessages).unsent;
  const waits = row.entry.waits === true;
  return (
    <div data-chat-unsent={waits ? "waits" : ""} className={cn(TURN, "flex min-w-0 flex-col")}>
      <div data-chat-user="" className="flex min-w-0 flex-col items-end gap-1">
        <SentFiles files={row.entry.files} />
        {row.entry.text && (
          <div data-find={row.id} className={cn(MINE, waits ? "text-dp-text-2" : "border border-dp-danger text-dp-text")}>
            <RefText text={row.entry.text} pictures={picturesOf(row.entry.files)} />
          </div>
        )}
      </div>
      <div className="mt-1 ml-auto flex items-center gap-1 text-xs">
        <span className={cn("px-1", waits ? "text-dp-text-2" : "text-dp-danger")}>{waits ? t.waits : t.label}</span>
        {!waits && (
          <Button type="button" size="xs" variant="outline" onClick={() => sendAgain(row.entry.id)}>
            {t.again}
          </Button>
        )}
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
        <AgentRow key={agent.id} agent={agent} />
      ))}
    </ul>
  );
}

/** One of the agent's own sub-agents: opened in place, what it was asked and what it answered. */
function AgentRow({ agent }: { agent: FeedAgent }) {
  const t = useMessages(chatMessages).agents;
  const [open, setOpen] = useState(false);
  const id = useId();
  const sought = useSought([`${agent.id}:task`, `${agent.id}:result`]);
  useEffect(() => {
    if (sought) setOpen(true);
  }, [sought]);
  const has = agent.prompt !== "" || agent.result !== "";
  const line = (
    <>
      <StatusDot state={AGENT_DOT[agent.status]} />
      <span data-find={`${agent.id}:title`} title={agent.title} className="min-w-0 truncate text-dp-text">
        {agent.title || t.untitled}
      </span>
      <span className={cn("ml-auto shrink-0 text-xs", agent.status === "failed" ? "text-dp-danger" : "text-dp-text-2")}>{t[agent.status]}</span>
    </>
  );
  if (!has) return <li className="flex min-h-9 min-w-0 items-center gap-2 px-3 py-1.5 text-(length:--text-ui)">{line}</li>;
  return (
    <li className="min-w-0 text-(length:--text-ui)">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg px-3 py-1.5 text-left transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
      >
        {line}
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-3 transition-[rotate] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
      </button>
      {open && (
        <dl id={id} className="max-h-96 overflow-y-auto px-3 pt-0.5 pb-3">
          {([["task", agent.prompt], ["result", agent.result]] as const).map(
            ([part, words]) =>
              words && (
                <div key={part} className="mt-1.5 min-w-0">
                  <dt className="text-xs text-dp-text-2">{t[part]}</dt>
                  <dd data-find={`${agent.id}:${part}`} className="mt-0.5">
                    <Markdown text={words} reading className="leading-5 text-dp-text select-text" />
                  </dd>
                </div>
              ),
          )}
        </dl>
      )}
    </li>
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
            <span data-find={`${row.id}:${i}`} className="min-w-0 break-words">{step.title}</span>
            <span className="sr-only">{t[step.state]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The plan the agent proposes, whole, set apart from its words: what the person says yes to must be there to read. */
function ProposalRow({ id, markdown }: { id: string; markdown: string }) {
  const { proposal: t, copy } = useMessages(chatMessages);
  return (
    <section aria-label={t.label} data-chat-proposal="" className="min-w-0 rounded-lg border border-dp-line px-3 py-2">
      <p className="flex items-center justify-between gap-2 text-xs text-dp-text-2">
        {t.label}
        <CopyButton text={markdown} label={copy.plan} className="-my-1 -mr-1 bg-transparent" />
      </p>
      <div data-find={id}>
        <Markdown text={markdown} reading className={cn("mt-1.5 leading-5 text-dp-text select-text", REPLY)} />
      </div>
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

/** What the agent asked, where it asked, and how it ended; while it waits, its card stands over the message field, and this line is for
 * screen readers alone (`pinned`): the list says what is new, and in sight it would be the card's words twice. */
const RequestRow = memo(function RequestRow({ row, outcome, pinned }: { row: Of<"request">; outcome: ReturnType<ChatShown["outcomeOf"]>; pinned: boolean }) {
  const t = useMessages(chatMessages).request;
  const { requestKind, prompt } = row.entry;
  const what = requestKind === "command" ? t.command : requestKind === "file-change" ? t.fileChange : t.other;
  return (
    <div data-chat-request={outcome} title={prompt} className={pinned ? "sr-only" : "flex min-h-7 min-w-0 items-center gap-2 text-xs text-dp-text-2"}>
      <ShieldQuestion aria-hidden className="size-3.5 shrink-0 text-dp-text-3" />
      <span className="shrink-0">{what}</span>
      {prompt && <code data-find={row.id} className="min-w-0 truncate font-mono text-dp-text">{prompt.split(/\r?\n/, 1)[0]}</code>}
      <span className={cn("ml-auto shrink-0", outcome === "waiting" ? "text-dp-wait" : "text-dp-text-3")}>{t[outcome]}</span>
    </div>
  );
});
