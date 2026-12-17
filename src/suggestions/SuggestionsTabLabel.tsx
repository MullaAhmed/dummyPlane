import { useEffect } from "react";
import { useMessages } from "@/i18n";
import { suggestionsMessages } from "./messages";
import { loadSuggestions, useWaitingCount } from "./store";

/** The Suggestions tab's label: its name, and how many wait for an answer, once any does. The project's suggestions are read for it, the view closed. */
export function SuggestionsTabLabel({ projectId }: { projectId: string }) {
  const t = useMessages(suggestionsMessages);
  const waiting = useWaitingCount(projectId);
  useEffect(() => {
    void loadSuggestions(projectId).catch((error: unknown) => console.warn("suggestions not read for the tab's count", error));
  }, [projectId]);
  return (
    <>
      {t.tab}
      {waiting > 0 && (
        <span role="img" data-tab-count aria-label={t.view.count(waiting)} className="ml-1.5 font-mono text-xs text-dp-text-3 tabular-nums">
          {waiting}
        </span>
      )}
    </>
  );
}
