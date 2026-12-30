import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { INSTANT } from "@/lib/answerHold";
import type { ChatMode } from "@/nodes/types";
import { HintedButton } from "@/shell/buttons";
import { AskAnswers, AskCard, Sending } from "./AskCard";
import { chatMessages } from "./messages";
import { planChoices } from "./planChoices";
import type { ChatActions } from "./shown";

/**
 * The answer to a plan the agent proposed, which stands whole in the conversation above: its buttons are
 * `./planChoices.ts`'s, the Chat view's too, and the press is that choice of permission.
 */
export function PlanReadyCard({ plan, mode, write, goAhead }: { plan: string; mode: ChatMode; write: () => void; goAhead: NonNullable<ChatActions["goAhead"]> }) {
  const all = useMessages(chatMessages);
  const t = all.proposal;
  const [sending, setSending] = useState(false);
  const { how, go: choices } = planChoices(mode, all);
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
      <p className="text-xs leading-4 text-pretty text-dp-text-2">{how}</p>
      {/* Live before the chat is the active node (canvas/liveControls.ts), as the blocked card's. */}
      <div data-node-chrome="">
        <AskAnswers aside={sending && <Sending />}>
          <Button type="button" size="sm" variant="outline" data-write-answer="" {...INSTANT} disabled={sending} onClick={write}>
            {t.write}
          </Button>
          {choices.map(({ mode: next, label, hint }, at) => {
            const look = { size: "sm", variant: at === choices.length - 1 ? undefined : "outline", disabled: sending, onClick: () => go(next) } as const;
            return hint ? (
              <HintedButton key={next} hint={hint} hintSide="top" {...look}>
                {label}
              </HintedButton>
            ) : (
              <Button key={next} type="button" {...look}>
                {label}
              </Button>
            );
          })}
        </AskAnswers>
      </div>
    </AskCard>
  );
}
