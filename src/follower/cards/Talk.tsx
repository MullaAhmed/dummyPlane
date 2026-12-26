import { useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, ShieldAlert } from "lucide-react";
import { ApprovalCard } from "@/chat/ApprovalCard";
import { QuestionCard } from "@/chat/QuestionCard";
import { Button } from "@/components/ui/button";
import { act, notDone, useActOn, type Act } from "../acts";
import type { ChatEnd } from "../doc";
import { followerMessages } from "../messages";

const t = followerMessages.act;

/**
 * What an agent asks the person, answered from this browser with the PC's own cards. A delete the guard asks about, and a
 * secret, are answered on the PC: said, with no button that would be refused.
 */
export function Asks({ nodeId, asks }: { nodeId: string; asks: NonNullable<ChatEnd["asks"]> }) {
  const approvals = asks.approvals.filter((one) => !one.guarded);
  const guarded = asks.approvals.filter((one) => one.guarded);
  const [approval] = approvals;
  const [question] = asks.questions;
  const more = approvals.length + asks.questions.length - 1;
  return (
    <div className="flex max-h-[calc(100cqh-4rem)] shrink-0 flex-col gap-2 overflow-y-auto px-3 pb-2">
      {guarded.map((one) => (
        <OnPc key={one.id} words={t.guarded}>
          {one.text}
        </OnPc>
      ))}
      {asks.secrets > 0 && <OnPc words={t.secret} />}
      {approval ? (
        <ApprovalCard key={approval.id} approval={approval} more={more} answer={(requestId, decision) => act("approve", { nodeId, threadId: approval.threadId, requestId, decision })} />
      ) : (
        question && (
          <QuestionCard
            key={question.requestId}
            ask={question}
            more={more}
            answer={(requestId, answers) => act("reply", { nodeId, threadId: question.threadId, requestId, answers: answers as Record<string, string | string[]> })}
            dismiss={({ requestId }) => act("reply", { nodeId, threadId: question.threadId, requestId, answers: null })}
          />
        )
      )}
    </div>
  );
}

function OnPc({ words, children }: { words: string; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-t border-dp-line pt-3 text-(length:--text-ui) leading-5">
      <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-wait" />
      <div className="min-w-0">
        <p>{words}</p>
        {children && <p className="mt-1 max-h-20 overflow-y-auto font-mono text-xs break-words whitespace-pre-wrap text-dp-text-2">{children}</p>}
      </div>
    </div>
  );
}

/** What is written and not sent, by agent: a card far away or on another canvas is not drawn, and must not lose it. */
const drafts = new Map<string, string>();

/** A message to an agent that is a chat: Enter sends, Shift and Enter goes to the next line. What did not go stays written. */
export function Compose({ nodeId, name }: { nodeId: string; name: string }) {
  const [text, setText] = useState(() => drafts.get(nodeId) ?? "");
  const [sending, setSending] = useState(false);
  const write = (next: string) => {
    if (next) drafts.set(nodeId, next);
    else drafts.delete(nodeId);
    setText(next);
  };
  const send = () => {
    if (!text.trim() || sending) return;
    setSending(true);
    void act("message", { nodeId, text }).then((done) => {
      setSending(false);
      if (done) write("");
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };
  return (
    <form
      className="flex min-w-0 flex-1 items-end gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        rows={1}
        value={text}
        readOnly={sending}
        aria-label={t.write(name)}
        placeholder={t.write(name)}
        onChange={(event) => write(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-32 min-h-7 min-w-0 flex-1 resize-none rounded-md border border-dp-field-edge bg-dp-field px-2 py-1 text-(length:--text-ui) leading-[1.125rem] text-dp-text outline-none placeholder:text-dp-text-2 focus-visible:ring-2 focus-visible:ring-dp-accent/70"
      />
      <Button type="submit" size="icon-sm" variant="outline" aria-label={sending ? t.sending : t.send} disabled={sending || !text.trim()}>
        <ArrowUp />
      </Button>
    </form>
  );
}

/** How the last act on this agent goes, when there is something to say of it. */
export function ActLine({ nodeId }: { nodeId: string }) {
  const last = useActOn(nodeId);
  const words = last && wordsOf(last);
  if (!words) return null;
  return (
    <p role="status" className="shrink-0 border-t border-dp-line px-3 py-2 text-xs leading-4 break-words text-dp-text">
      {words}
    </p>
  );
}

const wordsOf = (last: Act) => notDone(last) ?? (last.now.state === "waiting" ? t.waiting : last.now.state === "away" ? t.cut : null);
