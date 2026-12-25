import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";

/**
 * Something the agent waits on the person for: one look for an approval, a question and a secret, in the wait colour.
 * It stands over the message field, out of the scrolling list: rows arriving above never move its buttons under the
 * pointer. One at a time, the others counted (`more`).
 */
export function AskCard({ kind, icon: Icon, title, from, more, children }: { kind: string; icon: LucideIcon; title: string; from?: string; more: number; children: ReactNode }) {
  const t = useMessages(chatMessages).ask;
  return (
    // A question gives way where the card is short (its choices scroll, Answer and Skip stay); the others keep their height.
    <div
      data-pinned-approval=""
      data-ask={kind}
      data-approval={kind === "question" || kind === "secret" ? undefined : kind}
      role="group"
      aria-label={title}
      className={cn("flex min-w-0 flex-col gap-2 rounded-lg border border-dp-wait bg-dp-card p-3", kind === "question" ? "min-h-36" : "shrink-0")}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden className="size-4 shrink-0 text-dp-wait" />
        <p className="min-w-0 truncate text-(length:--text-ui) font-medium text-dp-text">{title}</p>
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

/** What was answered is on its way: the card's buttons are shut meanwhile. */
export function Sending() {
  return (
    <span role="status" className="text-xs text-dp-text-2">
      {useMessages(chatMessages).ask.sending}
    </span>
  );
}
