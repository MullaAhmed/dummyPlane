import { useEffect, useRef, useState } from "react";
import { FilePen, ShieldQuestion, SquareTerminal, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { HintedButton } from "@/shell/buttons";
import { AskAnswers, AskCard, Sending } from "./AskCard";
import { chatMessages } from "./messages";
import type { ChatActions, ShownApproval } from "./shown";
import { useCut } from "./useCut";

/** The guard's words in their parts: a sentence, or the list of what goes (`src-tauri/src/agents/delete_guard/told.rs`). */
export function guardWords(reason: string): (string | string[])[] {
  const parts: (string | string[])[] = [];
  for (const line of reason.split("\n")) {
    const last = parts.at(-1);
    if (!line.startsWith("- ")) line.trim() && parts.push(line);
    else if (Array.isArray(last)) last.push(line.slice(2));
    else parts.push([line.slice(2)]);
  }
  return parts;
}

/**
 * Leave the agent asks for: to run a command, change a file, or something else. An Allow is for what the person read:
 * what a screen cannot show of the request is said (`@/engine/approvalText`). Where dummyPlane's guard asks, or where the
 * request's end is nowhere to read, the easy answer is No: Deny is the filled button, in Allow's usual place, Enter never
 * presses Allow (the pointer or Space), and it is for this once.
 */
export function ApprovalCard({ approval, more, place, answer }: { approval: ShownApproval; more: number; /** Where it stands, when something else than the person moves it: its answers wait again at each new place. */ place?: string; answer: ChatActions["answer"] }) {
  const t = useMessages(chatMessages).approval;
  const [sending, setSending] = useState(false);
  // The whole of it, the command in it and the reason each scroll: an Allow is for what was read, so a cut one says so.
  const words = useCut<HTMLDivElement>(approval);
  const command = useCut<HTMLElement>(approval);
  const reason = useCut<HTMLDivElement>(approval);
  const parted = approval.guarded && approval.reason ? guardWords(approval.reason) : null;
  const listed = parted?.some((part) => typeof part !== "string") === true;
  const parts = [words, command, reason];
  const careful = approval.guarded === true || approval.endMissing === true;
  const allow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = allow.current;
    if (!button || !careful) return;
    // A native listener: on the canvas no key reaches React's own (`useNativeKeyDown`).
    const keepEnter = (event: KeyboardEvent) => event.key === "Enter" && event.preventDefault();
    button.addEventListener("keydown", keepEnter);
    return () => button.removeEventListener("keydown", keepEnter);
  }, [careful]);
  const title = approval.kind === "file-change" ? t.fileChange : approval.kind === "command" ? t.command : t.other;
  const icon = approval.kind === "file-change" ? FilePen : approval.kind === "command" ? SquareTerminal : ShieldQuestion;
  // Taken, the buttons stay shut until the engine settles the request and the card goes; not taken, they open again.
  const decide = (decision: "accept" | "acceptForSession" | "decline") => {
    setSending(true);
    void answer(approval.id, decision).then(
      (reached) => {
        if (!reached) setSending(false);
      },
      () => setSending(false),
    );
  };
  const warnings = [approval.hidden.length > 0 ? t.hidden(approval.hidden) : "", approval.cut ? t.cut : "", approval.endMissing ? t.endMissing : ""].filter(Boolean);
  const deny = (
    <Button type="button" size="sm" variant={careful ? "default" : "outline"} disabled={sending} onClick={() => decide("decline")}>
      {t.deny}
    </Button>
  );
  return (
    <AskCard kind={approval.kind} asked={place === undefined ? approval.id : `${approval.id} ${place}`} icon={icon} title={title} from={approval.from} more={more}>
      {/* In a low card the request and its reason scroll as one, so that the answers under them stay in sight. */}
      <div ref={words.ref} style={words.style} data-approval-words="" className="-m-0.5 flex max-h-[max(2.5rem,calc(100cqh-11.5rem))] min-w-0 shrink-0 flex-col gap-2 overflow-y-auto p-0.5 *:shrink-0">
        {approval.text ? (
          <code
            ref={command.ref}
            style={command.style}
            tabIndex={0}
            className={cn(
              "block [@container_(max-height:18rem)]:max-h-none overflow-y-auto rounded-md bg-dp-field px-2.5 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-dp-text outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70",
              // What goes is told folder by folder under it: the room is the list's.
              listed ? "max-h-[max(3rem,min(4.75rem,14cqh))]" : "max-h-[max(3rem,min(9rem,20cqh))]",
            )}
          >
            {approval.text}
          </code>
        ) : (
          <p className="text-xs text-dp-text-2">{t.noWords}</p>
        )}
        {approval.reason && (
          <div className={cn("flex items-start gap-1.5 text-xs leading-4", approval.guarded ? "text-dp-text" : "text-dp-text-2")}>
            {approval.guarded && <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-dp-wait" />}
            <div
              ref={reason.ref}
              style={reason.style}
              data-approval-reason=""
              tabIndex={listed ? 0 : undefined}
              className={cn(
                "[@container_(max-height:18rem)]:max-h-none min-w-0 overflow-y-auto rounded-sm break-words outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70",
                listed ? "flex max-h-[max(4rem,min(16rem,36cqh))] flex-1 flex-col gap-1.5 *:shrink-0" : "max-h-[max(2rem,min(8rem,16cqh))]",
              )}
            >
              {!approval.guarded
                ? `${t.reason} ${approval.reason}`
                : !listed
                  ? approval.reason
                  : parted?.map((part, at) =>
                      typeof part === "string" ? (
                        <p key={at}>{part}</p>
                      ) : (
                        <ul key={at} className="flex list-disc flex-col gap-0.5 pl-4 marker:text-dp-text-2">
                          {part.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      ),
                    )}
            </div>
          </div>
        )}
      </div>
      {/* Its room stays once the end is reached, or the buttons would move under the pointer. */}
      {parts.some((part) => part.cut) && (
        <p data-more-below="" className={cn("text-xs leading-4 text-dp-text-2", !parts.some((part) => part.below) && "invisible")}>
          {t.moreBelow}
        </p>
      )}
      {warnings.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs leading-4 text-dp-text">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-dp-wait" />
          <span className="min-w-0 break-words">{warnings.join(". ")}</span>
        </p>
      )}
      <AskAnswers aside={sending && <Sending />}>
        {!careful && deny}
        {!careful && (
          <HintedButton size="sm" variant="outline" hint={t.allowChatHint} hintSide="top" disabled={sending} onClick={() => decide("acceptForSession")}>
            {t.allowChat}
          </HintedButton>
        )}
        <Button ref={allow} type="button" size="sm" variant={careful ? "outline" : "default"} disabled={sending} onClick={() => decide("accept")}>
          {t.allow}
        </Button>
        {careful && deny}
      </AskAnswers>
    </AskCard>
  );
}
