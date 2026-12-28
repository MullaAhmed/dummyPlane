import { useState, type FormEvent } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
  resolvePendingUserInputAnswer,
} from "@/engine/ported/pendingUserInput";
import type { AskedQuestion, Question } from "@/engine/requests";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { HintedButton } from "@/shell/buttons";
import { ASK_PART, AskAnswers, AskCard, Sending } from "./AskCard";
import { chatMessages } from "./messages";
import type { ChatActions } from "./shown";
import { useCut } from "./useCut";

/** A ring in the quiet ink, and once chosen the accent's ring round a dot of it. */
const RADIO = "appearance-none rounded-full border border-dp-text-3 checked:border-dp-accent checked:bg-[radial-gradient(circle,var(--dp-accent)_0_3px,transparent_3.5px)] disabled:opacity-50";

/** The agent's own words come first on the card: the question's header, or that it asks. */
const titleOf = (question: AskedQuestion | undefined, plain: string) => question?.header.trim() || plain;

/**
 * A question the agent asks: its choices, and words of the person's own where it takes them. Answer opens once every
 * question that needs one has an answer; Skip lets it go on without. Several asked at once come one at a time, each whole,
 * with the way back. Enter goes on from a field, as a form does.
 */
export function QuestionCard({ ask, more, answer, dismiss }: { ask: Question; more: number; answer: ChatActions["answerQuestion"]; dismiss: ChatActions["dismissQuestion"] }) {
  const t = useMessages(chatMessages).question;
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>(() =>
    Object.fromEntries(ask.questions.flatMap((question) => (question.initialAnswer ? [[question.id, { customAnswer: question.initialAnswer }]] : []))),
  );
  const [sending, setSending] = useState(false);
  const [at, setAt] = useState(0);
  const question = ask.questions[at];
  const last = at >= ask.questions.length - 1;
  const several = ask.questions.length > 1;
  const list = useCut<HTMLDivElement>(question);
  const answersTo = (questions: readonly AskedQuestion[]) => (questions.some((one) => pickedNone(one, drafts[one.id])) ? null : buildPendingUserInputAnswers(questions, drafts));
  const answered = question !== undefined && answersTo([question]) !== null;
  const answers = answersTo(ask.questions);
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
    if (sending) return;
    if (!last) return answered ? setAt(at + 1) : undefined;
    if (answers) send(answer(ask.requestId, answers));
  };
  return (
    <AskCard kind="question" asked={`${ask.requestId}:${question?.id}`} icon={MessageCircleQuestion} title={titleOf(question, t.title)} from={ask.from} more={more}>
      <form onSubmit={submit} className="flex min-h-0 min-w-0 flex-col gap-3">
        <div ref={list.ref} style={list.style} data-ask-part="" data-cut={list.below ? "below" : undefined} className={cn(ASK_PART, "-m-0.5 min-h-10 p-0.5")}>
          {question && <Asked key={question.id} question={question} draft={drafts[question.id]} shut={sending} change={(draft) => setDrafts((all) => ({ ...all, [question.id]: draft }))} />}
        </div>
        <AskAnswers
          aside={
            sending ? (
              <Sending />
            ) : (
              several && (
                <p role="status" className="text-xs text-dp-text-2">
                  <Figures text={t.place(at + 1, ask.questions.length)} />
                </p>
              )
            )
          }
        >
          <HintedButton size="sm" variant="ghost" hint={t.skipHint} hintSide="top" disabled={sending} onClick={() => send(dismiss(ask))}>
            {several ? t.skipAll : t.skip}
          </HintedButton>
          {at > 0 && (
            <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => setAt(at - 1)}>
              {t.back}
            </Button>
          )}
          <Button type="submit" size="sm" disabled={sending || !(last ? answers : answered)}>
            {last ? t.answer : t.next}
          </Button>
        </AskAnswers>
      </form>
    </AskCard>
  );
}

/** Several may be picked and none is: the engine's client takes it for "none of these", which nobody said. Skip lets it go. */
function pickedNone(question: AskedQuestion, draft: PendingUserInputDraftAnswer | undefined): boolean {
  if (!question.multiSelect || question.required === false) return false;
  const answer = resolvePendingUserInputAnswer(question, draft);
  return Array.isArray(answer) && answer.length === 0;
}

function Asked({ question, draft, shut, change }: { question: AskedQuestion; draft: PendingUserInputDraftAnswer | undefined; shut: boolean; change: (draft: PendingUserInputDraftAnswer) => void }) {
  const t = useMessages(chatMessages).question;
  const own = question.allowCustomAnswer !== false;
  return (
    <fieldset disabled={shut} className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-2 text-(length:--text-ui) leading-5 break-words text-dp-text">{question.question}</legend>
      {question.options.map((option) => {
        const value = option.value ?? option.label;
        return (
          <label
            key={value}
            className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md border border-dp-line px-2.5 py-2 transition-[background-color,border-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover has-checked:border-dp-accent has-checked:bg-dp-accent-soft has-focus-visible:ring-2 has-focus-visible:ring-dp-accent/70"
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
          className="shrink-0"
          aria-label={question.options.length > 0 ? t.own : question.question}
          placeholder={question.options.length > 0 ? t.own : t.write}
          value={draft?.customAnswer ?? ""}
          onChange={(event) => change(setPendingUserInputCustomAnswer(question, draft, event.target.value))}
        />
      )}
    </fieldset>
  );
}
