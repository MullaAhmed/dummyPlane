import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";

/**
 * Something the agent waits on the person for: one look for an approval, a question and a secret, in the wait colour.
 * It stands over the message field, out of the scrolling list: rows arriving above never move its buttons under the
 * pointer. One at a time, the others counted (`more`). No box of its own: a hairline above it and its title in the wait
 * colour, as the canvas's card has the one amber edge already. Its quiet buttons have a fill and no line.
 * `asked` names what it asks: the next one takes its place at once, so its buttons wait until it can have been read, No's
 * too, as the agent is told it (`@/lib/answerHold`). None for a card with nothing to answer on it.
 */
export function AskCard({ kind, asked = null, icon: Icon, title, from, more, children }: { kind: string; asked?: string | null; icon: LucideIcon; title: string; from?: string; more: number; children: ReactNode }) {
  const t = useMessages(chatMessages).ask;
  const hold = useAnswerHold(asked);
  return (
    // A question gives way where the card is short (its choices scroll, Answer and Skip stay); the others keep their height.
    <div
      ref={hold}
      data-pinned-approval=""
      data-ask={kind}
      data-approval={kind === "question" || kind === "secret" ? undefined : kind}
      role="group"
      aria-label={title}
      className={cn(
        "flex min-w-0 flex-col gap-2 border-t border-dp-line px-1.5 pt-3.5 pb-1 [@container_(max-height:18rem)]:pt-2 [@container_(max-height:18rem)]:pb-0",
        "[&_[data-variant=outline]]:border-transparent [&_[data-variant=outline]]:bg-dp-text/9 [&_[data-variant=outline]]:hover:bg-dp-text/15",
        kind === "question" ? "min-h-36 [@container_(max-height:18rem)]:min-h-32" : "shrink-0",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden className="size-4 shrink-0 text-dp-wait" />
        <p className="min-w-0 truncate text-(length:--text-ui) font-medium text-dp-wait">{title}</p>
        {from && <p className="min-w-0 truncate text-xs text-dp-text-2">{t.from(from)}</p>}
        {more > 0 && (
          <p className="ml-auto shrink-0 text-xs text-dp-text-2">
            <Figures text={t.more(more)} />
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

/**
 * The long part of what asks: it takes the room it needs before the conversation does, and scrolls once the field and its
 * answers leave it no more. A card on the canvas grows for it to show whole (`data-ask-part`, @/nodes/terminal/askRoom).
 */
export const ASK_PART = "max-h-[max(2.5rem,100cqh-11.5rem)] min-w-0 overflow-y-auto";

/** The answers, at the right as a dialog's, the one that goes on last; `aside` stands at the left. */
export function AskAnswers({ aside, children }: { aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
      {aside && <div className="mr-auto min-w-0">{aside}</div>}
      {children}
    </div>
  );
}

/** What was answered is on its way: the card's buttons are shut meanwhile. */
export function Sending() {
  return (
    <span role="status" className="text-xs text-dp-text-2">
      {useMessages(chatMessages).ask.sending}
    </span>
  );
}
