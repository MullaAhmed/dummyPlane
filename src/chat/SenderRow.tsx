import { createContext, useContext, useEffect, useId, useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import { agentMark, type AgentMark as Mark, type Sender } from "@/engine/together/sender";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { Markdown } from "@/openui/plainParts";
import { useSought } from "./find/sought";
import { chatMessages } from "./messages";

/** Longer than this, an agent's message folds to its first line: agents write each other long reports. */
const isLong = (text: string) => text.length > 160 || text.trim().includes("\n");

/** Its first line, as plain words: what a folded message shows. */
const firstLine = (text: string) =>
  (text.split("\n").find((line) => line.trim()) ?? "")
    .replace(/^#+\s+|^[-*]\s+|\*\*|__|`/g, "")
    .trim();

/** "Batman sent a message", "Joker reported: done": who sent it and what it is, in words. */
export function useSenderWords() {
  const t = useMessages(chatMessages).sender;
  return (sender: Sender): string => {
    if (sender.from === "app") return t.app;
    if (sender.from === "claimed") return t.claimed(sender.name);
    if (sender.what === "answer") return t.answer[sender.status === "failed" ? "failed" : "done"];
    if (sender.what === "report") return t.report(t.status[sender.status as keyof typeof t.status] ?? sender.status);
    return sender.what === "task" ? t.task : t.message;
  };
}

/** The marks of a chat's agents (`agentMarks`): two agents of one chat differ. Outside one, each agent's own. */
export const ChatMarks = createContext<Readonly<Record<string, Mark>>>({});

/** A message's time, as the feed writes it under the words ("10:42"); none when the engine gave none. */
export function timeOf(at: string | undefined): string | null {
  const date = at ? new Date(at) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
}

/**
 * On the canvas's card a message's time is out of sight until the pointer or the keyboard is on the message (or the
 * keyboard on the conversation): the words come first there. By opacity: its place is kept, so nothing moves, and a
 * screen reader reads it always. The resting card, which takes no pointer, is told by `@/canvas/messageUnderPointer`.
 * In the Chat view it stands as it did.
 */
export const CARD_TIME =
  "transition-opacity duration-(--dp-dur-fast) ease-(--dp-ease-out) in-data-[chat]:opacity-0 group-hover/said:opacity-100 group-focus-within/said:opacity-100 group-data-[under-pointer]/said:opacity-100 group-focus-visible/log:opacity-100";

/** An agent's mark: its initial on its tint (`agentMark`), the same in the chat page. "?" for one only said to be. */
export function AgentMark({ name }: { name: string | null }) {
  const marks = useContext(ChatMarks);
  const mark = name ? (marks[name] ?? agentMark(name)) : null;
  return (
    <span
      aria-hidden
      data-agent-mark=""
      className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs leading-none font-semibold text-dp-text"
      style={mark ? { background: `color-mix(in oklab, ${mark.tint} 22%, var(--dp-surface))`, borderColor: `color-mix(in oklab, ${mark.tint} 60%, transparent)` } : { borderStyle: "dashed", borderColor: "var(--dp-line-strong)" }}
    >
      {mark?.initial ?? "?"}
    </span>
  );
}

/** Folded, until find goes to the words of `id` (`./find`); what it opened stays open. */
function useFold(id: string) {
  const [open, setOpen] = useState(false);
  const sought = useSought([id]);
  useEffect(() => {
    if (sought) setOpen(true);
  }, [sought]);
  return [open, setOpen] as const;
}

/**
 * dummyPlane's own words: one small quiet line across the feed, as the page draws its notices. `short`, when given, is the
 * line written for the person ("dummyPlane stopped this turn"), the full words to the agent behind it; else the line is
 * the words' start. What does not fit opens on a press.
 */
export function NoticeRow({ id: find, text, short }: { id: string; text: string; short?: string }) {
  const t = useMessages(chatMessages).sender;
  const [open, setOpen] = useFold(find);
  const id = useId();
  const line = short ?? firstLine(text);
  const more = short !== undefined || line !== text.trim();
  return (
    <div data-chat-sender="app" className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2 text-xs leading-4 text-dp-text-2">
        <span aria-hidden className="h-px min-w-3 flex-1 bg-dp-line" />
        <button
          type="button"
          disabled={!more}
          aria-expanded={more ? open : undefined}
          aria-controls={more ? id : undefined}
          title={more && !open ? t.more : undefined}
          onClick={() => setOpen(!open)}
          className="flex max-w-[85%] min-w-0 items-center gap-1.5 rounded-sm outline-none enabled:hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 disabled:cursor-text"
        >
          <Info aria-hidden className="size-3 shrink-0" />
          {/* A line written for the person names dummyPlane itself ("dummyPlane stopped this turn"). */}
          {short === undefined && <span className="shrink-0 font-medium">dummyPlane</span>}
          <span data-find={more ? undefined : find} className={cn("min-w-0 select-text", short !== undefined && "font-medium", open ? "whitespace-normal" : "truncate")}>{short === undefined ? `· ${line}` : line}</span>
          {more && <ChevronDown aria-hidden className={cn("size-3 shrink-0 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-180")} />}
        </button>
        <span aria-hidden className="h-px min-w-3 flex-1 bg-dp-line" />
      </div>
      {open && (
        <p id={id} data-find={find} className="mx-auto max-w-[85%] text-xs leading-4 break-words whitespace-pre-wrap text-dp-text-2 select-text">
          {text}
        </p>
      )}
    </div>
  );
}

/**
 * A message the person did not write. Another agent's stands at the left, its mark and name above an outlined bubble,
 * folded to one line when long; dummyPlane's own is a quiet line across. Neither stands where the person's words do.
 */
export function SenderRow({ id: find, sender, at }: { id: string; sender: Sender; at?: string }) {
  const t = useMessages(chatMessages).sender;
  const { untitled } = useMessages(chatMessages).agents;
  const words = useSenderWords();
  const [open, setOpen] = useFold(find);
  const id = useId();
  if (sender.from === "app") return <NoticeRow id={find} text={sender.text} />;
  const claimed = sender.from === "claimed";
  const name = claimed ? null : sender.name || untitled;
  const long = isLong(sender.text);
  const failed = sender.from === "agent" && (sender.what === "report" || sender.what === "answer") && sender.status === "failed";
  return (
    <article data-chat-sender={sender.from} title={claimed ? t.unchecked : undefined} className={cn("flex max-w-[88%] min-w-0 items-start gap-2", open && "w-[88%]")}>
      <AgentMark name={name} />
      <div className="min-w-0 flex-1">
        <header className="flex min-w-0 items-baseline gap-1.5 text-xs">
          {name && (
            <span title={name} className="min-w-0 truncate font-medium text-dp-text">
              {name}
            </span>
          )}
          <span className={cn("shrink-0", failed ? "text-dp-danger" : "text-dp-text-2")}>{words(sender)}</span>
          {timeOf(at) && <span data-said-at="" className={cn("shrink-0 text-dp-text-2 tabular-nums", CARD_TIME)}>· {timeOf(at)}</span>}
        </header>
        <div className={cn("mt-1 w-fit max-w-full rounded-2xl rounded-tl-md border bg-dp-surface text-(length:--text-ui) leading-5 text-dp-text", claimed ? "border-dashed border-dp-line-strong" : "border-dp-line", open && "w-full")}>
          {!long ? (
            <div data-find={find}>
              <Markdown text={sender.text} reading className="px-3 py-2 text-dp-text select-text" />
            </div>
          ) : (
            <>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setOpen(!open)}
                className="flex w-full min-w-0 items-end gap-2 rounded-2xl px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70"
              >
                <span className={cn("min-w-0 flex-1", open ? "truncate" : "line-clamp-4 break-words")}>{firstLine(sender.text)}</span>
                <span className="shrink-0 text-xs leading-5 text-dp-text-2">{open ? t.fold : t.open}</span>
                <ChevronDown aria-hidden className={cn("mb-[3px] size-3.5 shrink-0 text-dp-text-3 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-180")} />
              </button>
              {open && (
                <div id={id} data-find={find} className="max-h-96 overflow-y-auto border-t border-dp-line px-3 pt-2 pb-3">
                  <Markdown text={sender.text} reading className="text-dp-text select-text" />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
}
