import { useEffect } from "react";
import { BookOpen } from "lucide-react";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import NotesWorkspace from "@/notes/NotesWorkspace";
import { notesSession } from "@/notes/notesSession";
import { laneInDock } from "@/shell/layout";
import { useWorkWindowPlace } from "@/shell/lane";
import { isDirty } from "@/studio/fileSession";
import { SuggestionsTabLabel } from "@/suggestions/SuggestionsTabLabel";
import { SuggestionsView } from "@/suggestions/SuggestionsView";
import { InstructionsView } from "./InstructionsView";
import { LearnedView } from "./LearnedView";
import { OverviewView } from "./OverviewView";
import { loadMemoryView, showMemoryView, useMemoryUi, type MemoryView } from "./memoryStore";
import { memoryMessages } from "./messages";

/**
 * The project's memory, in a workspace tab of its own (docs/design/memory-panel.md): what every agent of the project
 * should know before it plans or delegates, for the user to read and correct. Its views head it: the memory at a
 * glance, the user's standing instructions, what agents learned, and the project's notes, which are the page they
 * were, whole. Only the view on screen is mounted: the notes' save key and disk watch are theirs alone.
 */
export default function MemoryWorkspace({ projectId }: { projectId: string }) {
  const t = useMessages(memoryMessages);
  const lane = laneInDock(useWorkWindowPlace());
  const view = useMemoryUi((s) => s.view);

  // Back on a note left modified: where it was being written. Else where the tab was left.
  useEffect(() => {
    if (isDirty(notesSession(projectId).getState())) showMemoryView("notes");
    else void loadMemoryView();
  }, [projectId]);

  return (
    // The whole docked frame, less an occupied lane where it fits (shell/layout.ts): the Agents panel floats over a page.
    <div data-memory aria-label={t.title} className="flex min-w-0 flex-1 text-dp-text" style={{ paddingRight: lane }}>
      <section className={cn("@container flex min-w-0 flex-1 flex-col overflow-hidden", lane > 0 && "border-r border-dp-line")}>
        {view !== null && (
          <PanelTabs value={view} onValueChange={(next) => showMemoryView(next as MemoryView)} className="min-h-0 flex-1">
            <header className="flex h-10 shrink-0 items-end gap-5 border-b border-dp-line px-3">
              {/* As tall as the views and at the bar's foot with them: one line of words. */}
              <span className="flex h-8 shrink-0 items-center gap-2">
                <BookOpen aria-hidden className="size-4 shrink-0 text-dp-text-2" />
                {/* The workspace's tab already says it: where the views need the room, only a screen reader hears it. */}
                <h2 className="text-sm font-medium @max-2xl:sr-only">{t.title}</h2>
              </span>
              {/* The views head the whole tab: the line look, their underline on the bar's own hairline. */}
              <PanelTabsList look="line" aria-label={t.viewsLabel} className="-mb-px border-b-0">
                <PanelTabsTrigger value="overview">{t.views.overview}</PanelTabsTrigger>
                <PanelTabsTrigger value="instructions">{t.views.instructions}</PanelTabsTrigger>
                <PanelTabsTrigger value="learned">{t.views.learned}</PanelTabsTrigger>
                <PanelTabsTrigger value="notes">{t.views.notes}</PanelTabsTrigger>
                <PanelTabsTrigger value="suggestions">
                  <SuggestionsTabLabel projectId={projectId} />
                </PanelTabsTrigger>
              </PanelTabsList>
            </header>
            <PanelTabsContent value="overview" tabIndex={-1} className="flex-1">
              <OverviewView projectId={projectId} />
            </PanelTabsContent>
            <PanelTabsContent value="instructions" tabIndex={-1} className="flex-1">
              <InstructionsView projectId={projectId} />
            </PanelTabsContent>
            <PanelTabsContent value="learned" tabIndex={-1} className="flex-1">
              <LearnedView projectId={projectId} />
            </PanelTabsContent>
            <PanelTabsContent value="notes" tabIndex={-1} className="flex-1">
              <NotesWorkspace projectId={projectId} />
            </PanelTabsContent>
            <PanelTabsContent value="suggestions" tabIndex={-1} className="flex-1">
              <SuggestionsView projectId={projectId} />
            </PanelTabsContent>
          </PanelTabs>
        )}
      </section>
    </div>
  );
}
