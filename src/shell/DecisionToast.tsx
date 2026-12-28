import type { HTMLAttributes } from "react";
import { CircleQuestionMark } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TOAST_CLASSES, TOAST_TONES } from "@/components/ui/sonner";
import { INSTANT } from "@/lib/answerHold";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { cn } from "@/lib/utils";
import { AccentButton } from "@/shell/buttons";

/** A question's toast: what it asks, and its two answers, the one that acts first. */
export interface Decision {
  title: string;
  /** One quiet line: what the answer does, or leaves. */
  description?: string;
  action: { label: string; onClick: () => void };
  cancel: { label: string; onClick: () => void };
}

/**
 * A question in a toast (docs/design-system.md, Alerts): the toasts' own grid, the question mark every question wears, the
 * waiting colour at its edge (index.css, by the mark its caller gives), and the answer that acts as `AccentButton` first. The
 * plain toast's action is a word at the end of a line, which reads as a side action, not as the answer to a question. One
 * question replaces another in place, and moves up when one goes: the answer that acts waits (`@/lib/answerHold`).
 */
export function QuestionCard({ title, description, action, cancel, ...mark }: Decision & Omit<HTMLAttributes<HTMLDivElement>, "title" | "children">) {
  const hold = useAnswerHold(`${title}\n${description ?? ""}`);
  return (
    <div ref={hold} {...mark} className="dp-glass-strong grid w-(--width) grid-cols-[16px_minmax(0,1fr)] gap-x-2 gap-y-0.5 rounded-lg px-3 pt-[9px] pb-3 text-dp-text">
      <CircleQuestionMark aria-hidden className={cn("mt-0.5 size-4", TOAST_TONES.question)} />
      <p className={TOAST_CLASSES.title}>{title}</p>
      {description && <p className={cn("col-start-2", TOAST_CLASSES.description)}>{description}</p>}
      <div className="col-start-2 mt-2 flex gap-1">
        <AccentButton size="sm" onClick={action.onClick}>
          {action.label}
        </AccentButton>
        <Button type="button" {...INSTANT} variant="ghost" size="sm" className="text-dp-text-2 hover:text-dp-text" onClick={cancel.onClick}>
          {cancel.label}
        </Button>
      </div>
    </div>
  );
}

/** Shows the question `id` until it is answered or dismissed: a newer one with the same id replaces it in place. */
export function showDecisionToast(id: string, decision: Decision): void {
  toast.custom(() => <QuestionCard data-decision-toast {...decision} />, { id, duration: Infinity });
}
