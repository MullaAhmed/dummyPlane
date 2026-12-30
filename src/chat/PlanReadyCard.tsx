import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { INSTANT } from "@/lib/answerHold";
import type { ChatMode } from "@/nodes/types";
import { HintedButton } from "@/shell/buttons";
import { AskAnswers, AskCard, Sending } from "./AskCard";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";

/**
 * The answer to a plan the agent proposed, which stands whole in the conversation above. In Plan only a yes needs another
 * permission, and never picks one unsaid: each button names what the chat may do from then on, in the words of its
 * permissions (`ModeChoice`), and the press is that choice. Auto is not offered here: it is picked where it says what it
 * does.
 */
export function PlanReadyCard({ plan, mode, write, goAhead }: { plan: string; mode: ChatMode; write: () => void; goAhead: NonNullable<ChatActions["goAhead"]> }) {
  const all = useMessages(chatMessages);
  const t = all.proposal;
  const [sending, setSending] = useState(false);
  const go = (picked: ChatMode) => {
    setSending(true);
    // Taken, the card goes as the turn starts; not taken, its buttons open again and the chat, or a toast, says why.
    void goAhead(picked).then(
      (went) => !went && setSending(false),
      () => setSending(false),
    );
  };
  return (
    <AskCard kind="plan" asked={plan} icon={ListChecks} title={t.title} more={0}>
      <p className="text-xs leading-4 text-pretty text-dp-text-2">{mode === "plan" ? t.how : t.howFree}</p>
      {/* Live before the chat is the active node (canvas/liveControls.ts), as the blocked card's. */}
      <div data-node-chrome="">
        <AskAnswers aside={sending && <Sending />}>
          <Button type="button" size="sm" variant="outline" data-write-answer="" {...INSTANT} disabled={sending} onClick={write}>
            {t.write}
          </Button>
          {mode === "plan" ? (
            <>
              <HintedButton size="sm" variant="outline" hint={all.mode.does.edits[0]} hintSide="top" disabled={sending} onClick={() => go("edits")}>
                {t.goEdits}
              </HintedButton>
              <HintedButton size="sm" hint={all.mode.does.asks[0]} hintSide="top" disabled={sending} onClick={() => go("asks")}>
                {t.goAsks}
              </HintedButton>
            </>
          ) : (
            <Button type="button" size="sm" disabled={sending} onClick={() => go(mode)}>
              {t.go}
            </Button>
          )}
        </AskAnswers>
      </div>
    </AskCard>
  );
}
