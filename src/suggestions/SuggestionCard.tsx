import { useId, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { acceptMemoryItem, acceptAllMemory, acceptSuggestion, answerFollowUp, dismissMemoryItem, dismissSuggestion } from "./accept";
import { DraftPreview } from "./DraftPreview";
import { suggestionsMessages } from "./messages";
import type { Suggestion } from "./types";

/**
 * One suggestion of the inbox (docs/design/suggestions.md, The inbox): its kind and who spotted it, what it is, why, a
 * short look at the draft, the evidence behind a disclosure, then Accept and Dismiss. A memory suggestion has Accept
 * all and Dismiss all, and an Accept and Dismiss on each of its edits. One that was accepted and still asks whether
 * its facts stay in the memory shows that question alone. Buttons wait while an answer is being saved.
 */
export function SuggestionCard({ projectId, suggestion }: { projectId: string; suggestion: Suggestion }) {
  const t = useMessages(suggestionsMessages);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  // Once one is answered, the next moves up under the pointer.
  const hold = useAnswerHold(`${suggestion.id}:${suggestion.status}`);

  /** One answer at a time: the buttons wait, and a failure the accept code did not say is said here. */
  const answer = async (run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await run();
    } catch (error) {
      toastError(t.view.answerFailed, { error });
    } finally {
      setBusy(false);
    }
  };

  const source = suggestion.source === "agent" ? t.sources.agent(suggestion.by ?? "") : t.sources[suggestion.source];

  if (suggestion.status === "accepted" && suggestion.followUp === "facts") {
    const facts = suggestion.draft.kind === "skill" ? (suggestion.draft.facts?.length ?? 0) : 0;
    return (
      <article ref={hold} aria-labelledby={titleId} data-suggestion={suggestion.id} data-follow-up className="flex flex-col gap-3 rounded-lg border border-dp-line p-4">
        <header className="flex flex-col gap-1">
          <h3 id={titleId} className="text-(length:--text-ui) leading-5 font-medium text-dp-text">
            {suggestion.title}
          </h3>
          <p className="text-xs leading-5 text-dp-text-2">{t.followUp.facts(facts)}</p>
        </header>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} data-follow-up-keep onClick={() => void answer(() => answerFollowUp(projectId, suggestion.id, false))}>
            {t.followUp.keep}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} data-follow-up-forget onClick={() => void answer(() => answerFollowUp(projectId, suggestion.id, true))}>
            {t.followUp.forget}
          </Button>
        </div>
      </article>
    );
  }

  const memory = suggestion.draft.kind === "memory";
  return (
    <article ref={hold} aria-labelledby={titleId} data-suggestion={suggestion.id} data-kind={suggestion.kind} className="flex flex-col gap-3 rounded-lg border border-dp-line p-4">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span data-kind-tag className="rounded-sm border border-dp-line px-1.5 py-px text-xs leading-5 text-dp-text-2">
            {t.kinds[suggestion.kind]}
          </span>
          <span data-source className="text-xs text-dp-text-3">
            {source}
          </span>
        </div>
        <h3 id={titleId} className="text-(length:--text-ui) leading-5 font-medium text-dp-text">
          {suggestion.title}
        </h3>
        {suggestion.why && (
          <p data-why className="text-xs leading-5 text-pretty text-dp-text-2">
            {suggestion.why}
          </p>
        )}
      </header>
      <DraftPreview draft={suggestion.draft} busy={busy} onAcceptItem={(fingerprint) => void answer(() => acceptMemoryItem(projectId, suggestion.id, fingerprint))} onDismissItem={(fingerprint) => void answer(() => dismissMemoryItem(projectId, suggestion.id, fingerprint))} />
      {suggestion.evidence.length > 0 && (
        <details data-evidence className="group/evidence">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm text-xs text-dp-text-2 select-none hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 group-open/evidence:rotate-90" />
            {t.view.evidence}
            <span className="font-mono text-dp-text-3 tabular-nums">{suggestion.evidence.length}</span>
          </summary>
          <ul className="mt-1.5 flex flex-col gap-0.5 pl-[18px]">
            {suggestion.evidence.map((line, index) => (
              <li key={`${index}:${line}`} className="text-xs leading-5 break-words text-dp-text-2">
                {line}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} data-suggestion-accept onClick={() => void answer(() => (memory ? acceptAllMemory(projectId, suggestion.id) : acceptSuggestion(projectId, suggestion.id)))}>
          {memory ? t.view.acceptAll : t.view.accept}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} className="text-dp-text-2" data-suggestion-dismiss onClick={() => void answer(() => dismissSuggestion(projectId, suggestion.id))}>
          {memory ? t.view.dismissAll : t.view.dismiss}
        </Button>
      </div>
    </article>
  );
}
