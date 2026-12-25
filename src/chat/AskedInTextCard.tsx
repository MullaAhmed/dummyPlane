import { useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { Markdown } from "@/openui/plainParts";
import { AskCard } from "./AskCard";
import type { AskedInText } from "./askedInText";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";

/**
 * A question the agent only wrote at the end of its reply: shown where its question tool's stand, so that no question
 * is left as plain text over a chat that says Ready. Told by its words (`@/agents/asksPerson`), which can be wrong: it
 * can be put aside.
 */
export function AskedInTextCard({ asked, write, say, putAside }: { asked: AskedInText; write: () => void } & Pick<ChatActions, "say" | "putAside">) {
  const t = useMessages(chatMessages).askedInText;
  const [sending, setSending] = useState(false);
  const answer = (words: string) => {
    setSending(true);
    // Taken, the card goes as the turn starts; not taken, its buttons open again and the chat says why.
    void say?.(words).then(
      (went) => !went && setSending(false),
      () => setSending(false),
    );
  };
  const quick = asked.yesOrNo && say !== undefined;
  return (
    <AskCard kind="text-question" icon={MessageCircleQuestion} title={t.title} more={0}>
      <div
        data-asked-words=""
        tabIndex={0}
        role="region"
        aria-label={t.title}
        className="max-h-[max(2.5rem,min(14rem,45cqh,100cqh-11.5rem))] min-w-0 overflow-y-auto rounded-md outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70"
      >
        <Markdown reading text={asked.part} />
      </div>
      {/* Live before the chat is the active node (canvas/liveControls.ts), as the blocked card's. */}
      <div data-node-chrome="" className="flex flex-wrap items-center gap-2">
        {quick && (
          <>
            <Button type="button" size="sm" disabled={sending} onClick={() => answer(t.yes)}>
              {t.yes}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => answer(t.no)}>
              {t.no}
            </Button>
          </>
        )}
        <Button type="button" size="sm" variant={quick ? "outline" : "default"} data-write-answer="" disabled={sending} onClick={write}>
          {t.write}
        </Button>
        {putAside && (
          <Button type="button" size="sm" variant="ghost" className="ml-auto" disabled={sending} onClick={putAside}>
            {t.aside}
          </Button>
        )}
      </div>
    </AskCard>
  );
}
