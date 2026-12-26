import { Suspense, useEffect, useState } from "react";
import { Library } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { HeadActions } from "@/settings/parts";
import { FloatingPage } from "@/settings/SettingsPage";
import { settingsPageStore } from "@/settings/settingsStore";
import { CrashNotice } from "@/shell/CrashNotice";
import { useWorkWindowPlace } from "@/shell/lane";
import { laneInDock } from "@/shell/layout";
import { shellMessages } from "@/shell/messages";
import { closeLibrary, enterLibrary, showLibrarySection, useLibraryPage } from "./libraryPageStore";
import { libraryPageMessages } from "./messages";
import type { LibrarySectionId } from "./sectionIds";
import { LIBRARY_SECTIONS } from "./sections";

/** The project's Library tab: it fills the docked frame (shell/ProjectView.tsx), as the Chat view and the Code page do. */
export function LibraryWorkspace() {
  const t = useMessages(libraryPageMessages);
  // Less an occupied lane where it fits: the Agents panel floats over a page.
  const lane = laneInDock(useWorkWindowPlace());
  return (
    <section data-library-page aria-label={t.title} className="flex min-w-0 flex-1 flex-col text-dp-text" style={{ paddingRight: lane }}>
      <LibrarySections titled lane={lane > 0} />
    </section>
  );
}

/** The Library over Home, where the plugins of every project are still to manage: a page as Settings is there, one at a time. */
export function LibraryHost() {
  const t = useMessages(libraryPageMessages);
  const open = useLibraryPage((s) => s.open);
  useEffect(() => {
    const stop = settingsPageStore.subscribe((s, before) => {
      if (s.open && !before.open) closeLibrary();
    });
    return () => {
      stop();
      closeLibrary();
    };
  }, []);
  if (!open) return null;
  return (
    <FloatingPage data-library-page="" title={t.title} icon={Library} closeLabel={t.close} close={closeLibrary} enter={enterLibrary} home>
      <LibrarySections />
    </FloatingPage>
  );
}

/** A tab of the page's head, as the Code page's: its underline on the head's own hairline, its focus ring round the word, not the row. */
const HEAD_TAB = "h-7.75 group-data-horizontal/tabs:after:bottom-[-11px]";

/** One head row, level with the Chat view's and the Code page's, then the chosen section's list and detail. Only the section on screen is mounted. */
function LibrarySections({ titled = false, lane = false }: { titled?: boolean; /** The Agents panel stands beside the page: a hairline ends it. */ lane?: boolean }) {
  const t = useMessages(libraryPageMessages);
  const loading = useMessages(shellMessages).loading;
  const section = useLibraryPage((s) => s.section);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  return (
    <HeadActions.Provider value={actions}>
      <PanelTabs value={section} onValueChange={(next) => showLibrarySection(next as LibrarySectionId)} className={cn("@container/page min-h-0 flex-1", lane && "border-r border-dp-line")}>
        <header data-library-tabs className="flex h-13 shrink-0 items-center gap-3 border-b border-dp-line px-4">
          {titled && (
            <>
              <span className="flex shrink-0 items-center gap-2">
                <Library aria-hidden className="size-4 shrink-0 text-dp-text-2" />
                <h2 className="text-(length:--text-ui) font-medium @max-2xl/page:sr-only">{t.title}</h2>
              </span>
              <span aria-hidden className="h-4.5 w-px shrink-0 bg-dp-line" />
            </>
          )}
          <PanelTabsList look="line" aria-label={t.title} className="shrink-0 border-b-0">
            {LIBRARY_SECTIONS.map(({ id }) => (
              <PanelTabsTrigger key={id} value={id} data-library-tab={id} className={HEAD_TAB}>
                {t.sections[id]}
              </PanelTabsTrigger>
            ))}
          </PanelTabsList>
          <div ref={setActions} data-section-actions className="ml-auto flex shrink-0 items-center gap-2" />
        </header>
        {LIBRARY_SECTIONS.map(({ id, component: Component }) => (
          // No tab stop of its own: every section holds controls.
          <PanelTabsContent key={id} value={id} data-section-content={id} tabIndex={-1} className="min-w-0 flex-1">
            <ErrorBoundary
              scope={t.scope(t.sections[id])}
              fallback={(error, retry) => (
                <div className="p-6">
                  <CrashNotice error={error} retry={retry} compact />
                </div>
              )}
            >
              <Suspense fallback={<EmptyState grace>{loading}</EmptyState>}>
                <Component />
              </Suspense>
            </ErrorBoundary>
          </PanelTabsContent>
        ))}
      </PanelTabs>
    </HeadActions.Provider>
  );
}

