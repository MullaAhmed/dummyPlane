import { useEffect, useMemo } from "react";
import { Inbox, Wrench } from "lucide-react";
import { useStore } from "zustand";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { messages, useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { EmptyPane } from "@/settings/parts";
import { startHarnessReview } from "./analyst";
import { inboxShown } from "./news";
import { SuggestionCard } from "./SuggestionCard";
import { suggestionsMessages } from "./messages";
import { loadSuggestions, suggestionsStore, useSuggestions } from "./store";
import { scanMemory } from "./watch";

/**
 * The project's Suggestions inbox (docs/design/suggestions.md, The inbox), a view of the Memory workspace: what
 * dummyPlane and the project's agents think should become part of the harness, a card each, the newest first, for the
 * user to accept or dismiss. Nothing changes before the user's answer. "Improve the harness" asks first, then opens the
 * analyst agent. While this view is on screen a new suggestion needs no toast.
 */
export function SuggestionsView({ projectId }: { projectId: string }) {
  const t = useMessages(suggestionsMessages);
  const status = useStore(suggestionsStore, (s) => s.status[projectId]);
  const items = useSuggestions(projectId);
  const newestFirst = useMemo(() => [...items].sort((a, b) => b.at - a.at), [items]);

  const read = () => void loadSuggestions(projectId).catch((error: unknown) => logError(t.view.readFailed, error));

  useEffect(() => {
    const failed = messages(suggestionsMessages).view.readFailed;
    const shown = inboxShown(projectId);
    void (async () => {
      try {
        await loadSuggestions(projectId);
        await scanMemory(projectId);
      } catch (error) {
        logError(failed, error);
      }
    })();
    return shown;
  }, [projectId]);

  const improve = () => void startHarnessReview(projectId);
  const improveButton = (
    <Button type="button" variant="outline" size="sm" data-improve-harness onClick={improve}>
      <Wrench aria-hidden />
      {t.harness.button}
    </Button>
  );

  if (status === "error" && items.length === 0) {
    return <InlineProblem title={t.view.readFailed} next={t.view.readNext} action={{ label: t.view.retry, onClick: read }} />;
  }
  if (status !== "ready" && items.length === 0) return <EmptyState grace>{t.view.reading}</EmptyState>;
  if (items.length === 0) {
    return (
      <EmptyPane data-suggestions="empty" icon={Inbox} title={t.view.empty} actions={improveButton}>
        {t.view.emptyHint}
      </EmptyPane>
    );
  }

  return (
    <div data-suggestions className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-6">
        <div className="flex items-start justify-between gap-4">
          <p className="max-w-[60ch] text-xs leading-5 text-pretty text-dp-text-2">{t.view.intro}</p>
          <span className="shrink-0">{improveButton}</span>
        </div>
        <ul aria-label={t.view.list} className="flex flex-col gap-3">
          {newestFirst.map((suggestion) => (
            <li key={suggestion.id}>
              <SuggestionCard projectId={projectId} suggestion={suggestion} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
