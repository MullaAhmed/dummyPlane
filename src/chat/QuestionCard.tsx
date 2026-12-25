import { useState, type FormEvent } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@/engine/ported/pendingUserInput";
import type { AskedQuestion, Question } from "@/engine/requests";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { AskCard, Sending } from "./AskCard";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";
import { useCut } from "./useCut";

/** A ring in the quiet ink, and once chosen the accent's ring round a dot of it. */
const RADIO = "appearance-none rounded-full border border-dp-text-3 checked:border-dp-accent checked:bg-[radial-gradient(circle,var(--dp-accent)_0_3px,transparent_3.5px)] disabled:opacity-50";

/** The agent's own words come first on the card: its header, or that it asks. */
const titleOf = (questions: readonly AskedQuestion[], plain: string) => (questions.length === 1 && questions[0].header.trim()) || plain;

/**
 * A question the agent asks: its choices, and words of the person's own where it takes them. Answer opens once every
 * question that needs one has an answer; Skip lets it go on without. Enter answers from a field, as a form does.
 */
export function QuestionCard({ ask, more, answer, dismiss }: { ask: Question; more: number; answer: ChatActions["answerQuestion"]; dismiss: ChatActions["dismissQuestion"] }) {
  const t = useMessages(chatMessages).question;
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>(() =>
    Object.fromEntries(ask.questions.flatMap((question) => (question.initialAnswer ? [[question.id, { customAnswer: question.initialAnswer }]] : []))),
  );
  const [sending, setSending] = useState(false);
  const list = useCut<HTMLDivElement>(ask);
  const answers = buildPendingUserInputAnswers(ask.questions, drafts);
  // Taken, the card stays shut until the engine settles the request and it goes; not taken, it opens again.
  const send = (reached: Promise<boolean>) => {
    setSending(true);
    void reached.then(
      (taken) => {
        if (!taken) setSending(false);
      },
      () => setSending(false),
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (answers && !sending) send(answer(ask.requestId, answers));
  };
  return (
    <AskCard kind="question" icon={MessageCircleQuestion} title={titleOf(ask.questions, t.title)} from={ask.from} more={more}>
      <form onSubmit={submit} className="flex min-h-0 min-w-0 flex-col gap-3">
        <div ref={list.ref} style={list.style} data-cut={list.below ? "below" : undefined} className="-m-0.5 flex max-h-[max(2.5rem,min(18rem,50cqh,100cqh-11.5rem))] min-h-10 min-w-0 flex-col gap-3 overflow-y-auto p-0.5 [@container_(max-height:18rem)]:max-h-[max(2.5rem,calc(100cqh-10.75rem))]">
          {ask.questions.map((question) => (
            <Asked key={question.id} question={question} draft={drafts[question.id]} shut={sending} change={(draft) => setDrafts((all) => ({ ...all, [question.id]: draft }))} />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" disabled={sending || !answers}>
            {t.answer}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={sending} onClick={() => send(dismiss(ask.requestId))}>
            {t.skip}
          </Button>
          {sending && <Sending />}
        </div>
      </form>
    </AskCard>
  );
}

function Asked({ question, draft, shut, change }: { question: AskedQuestion; draft: PendingUserInputDraftAnswer | undefined; shut: boolean; change: (draft: PendingUserInputDraftAnswer) => void }) {
  const t = useMessages(chatMessages).question;
  const own = question.allowCustomAnswer !== false;
  return (
    <fieldset disabled={shut} className="flex min-w-0 flex-col gap-0.5">
      <legend className="mb-1.5 text-(length:--text-ui) leading-5 break-words text-dp-text">{question.question}</legend>
      {question.options.map((option) => {
        const value = option.value ?? option.label;
        return (
          <label
            key={value}
            className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md px-1.5 py-1 transition-[background-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover has-checked:bg-dp-accent-soft has-focus-visible:ring-2 has-focus-visible:ring-dp-accent/70"
          >
            <input
              type={question.multiSelect ? "checkbox" : "radio"}
              name={question.id}
              checked={isPendingUserInputOptionSelected(question, draft, value)}
              onChange={() => change(togglePendingUserInputOptionSelection(question, draft, value))}
              // The radio is drawn with the app's tokens: the system's is a grey disc that reads as switched off.
              className={cn("mt-0.5 size-3.5 shrink-0 outline-none", question.multiSelect ? "accent-dp-accent" : RADIO)}
            />
            <span className="min-w-0">
              <span className="block text-(length:--text-ui) leading-[1.125rem] break-words text-dp-text">{option.label}</span>
              {option.description && <span className="block text-xs leading-4 break-words text-dp-text-2">{option.description}</span>}
            </span>
          </label>
        );
      })}
      {own && (
        <Input
          className="mt-1.5 shrink-0"
          aria-label={question.options.length > 0 ? t.own : question.question}
          placeholder={question.options.length > 0 ? t.own : t.write}
          value={draft?.customAnswer ?? ""}
          onChange={(event) => change(setPendingUserInputCustomAnswer(question, draft, event.target.value))}
        />
      )}
    </fieldset>
  );
}
