import { useState } from "react";
import { FilePen, ShieldQuestion, SquareTerminal, TriangleAlert } from "lucide-react";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { chatMessages } from "./messages";
import type { ChatActions, ShownApproval } from "./shown";

/**
 * The oldest request the agent waits on, over the message field and out of the scrolling list: rows arriving above can
 * never move Allow under the pointer. The others wait their turn in the same place, counted. An Allow is for what the
 * person read: what a screen cannot show of the request is said (`@/engine/approvalText`).
 */
export function PinnedApproval({ approvals, answer }: { approvals: readonly ShownApproval[]; answer: ChatActions["answer"] }) {
  const [first] = approvals;
  return first ? <ApprovalCard key={first.id} approval={first} more={approvals.length - 1} answer={answer} /> : null;
}

function ApprovalCard({ approval, more, answer }: { approval: ShownApproval; more: number; answer: ChatActions["answer"] }) {
  const t = useMessages(chatMessages).approval;
  const [sending, setSending] = useState(false);
  const title = approval.kind === "file-change" ? t.fileChange : approval.kind === "command" ? t.command : t.other;
  const Icon = approval.kind === "file-change" ? FilePen : approval.kind === "command" ? SquareTerminal : ShieldQuestion;
  // Taken, the buttons stay shut until the engine settles the request and the card goes; not taken, they open again.
  const decide = (decision: "accept" | "decline") => {
    setSending(true);
    void answer(approval.id, decision).then(
      (reached) => {
        if (!reached) setSending(false);
      },
      () => setSending(false),
    );
  };
  return (
    <div data-pinned-approval="" data-approval={approval.kind} role="group" aria-label={title} className="flex min-w-0 flex-col gap-2 rounded-lg border border-dp-wait bg-dp-card p-3">
      <div className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden className="size-4 shrink-0 text-dp-wait" />
        <p className="min-w-0 truncate text-(length:--text-ui) font-medium text-dp-text">{title}</p>
        {more > 0 && (
          <p className="ml-auto shrink-0 text-xs text-dp-text-2">
            <Figures text={t.more(more)} />
          </p>
        )}
      </div>
      {approval.text ? (
        <code
          tabIndex={0}
          className="block max-h-36 overflow-y-auto rounded-md border border-dp-line bg-dp-field px-2.5 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-dp-text outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70"
        >
          {approval.text}
        </code>
      ) : (
        <p className="text-xs text-dp-text-2">{t.noWords}</p>
      )}
      {(approval.hidden.length > 0 || approval.cut) && (
        <p className="flex items-start gap-1.5 text-xs leading-4 text-dp-text">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-dp-wait" />
          <span className="min-w-0 break-words">{[approval.hidden.length > 0 ? t.hidden(approval.hidden) : "", approval.cut ? t.cut : ""].filter(Boolean).join(". ")}</span>
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" disabled={sending} onClick={() => decide("accept")}>
          {t.allow}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => decide("decline")}>
          {t.deny}
        </Button>
        {sending && (
          <span role="status" className="text-xs text-dp-text-2">
            {t.sending}
          </span>
        )}
      </div>
    </div>
  );
}
