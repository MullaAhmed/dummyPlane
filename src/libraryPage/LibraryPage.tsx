import { Suspense, useEffect, useState } from "react";
import { Library } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { useMessages } from "@/i18n";
import { HeadActions } from "@/settings/parts";
import { FloatingPage } from "@/settings/SettingsPage";
import { settingsPageStore } from "@/settings/settingsStore";
import { CrashNotice } from "@/shell/CrashNotice";
import { useWorkWindowPlace } from "@/shell/lane";
import { LANE_TOP } from "@/shell/layout";
import { shellMessages } from "@/shell/messages";
import { closeLibrary, enterLibrary, showLibrarySection, useLibraryPage } from "./libraryPageStore";
import { libraryPageMessages } from "./messages";
import type { LibrarySectionId } from "./sectionIds";
import { LIBRARY_SECTIONS } from "./sections";

/** The project's Library tab: the page of what agents start from, standing as Memory and Settings do. */
export function LibraryWorkspace() {
  const t = useMessages(libraryPageMessages);
  const place = useWorkWindowPlace();
  return (
    <div className="absolute inset-0 flex pb-3 pl-3 text-dp-text" style={{ paddingTop: LANE_TOP, paddingRight: place.right }}>
      <section data-library-page aria-label={t.title} className="dp-glass-strong dp-page flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl">
        <LibrarySections titled />
      </section>
    </div>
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

/** One head row, then the chosen section's list and detail. Only the section on screen is mounted. */
function LibrarySections({ titled = false }: { titled?: boolean }) {
  const t = useMessages(libraryPageMessages);
  const loading = useMessages(shellMessages).loading;
  const section = useLibraryPage((s) => s.section);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  return (
    <HeadActions.Provider value={actions}>
      <PanelTabs value={section} onValueChange={(next) => showLibrarySection(next as LibrarySectionId)} className="@container/page min-h-0 flex-1">
        <header data-library-tabs className="flex h-12 shrink-0 items-end gap-5 border-b border-dp-line px-4">
          {titled && (
            <span className="-mb-px flex h-10 shrink-0 items-center gap-2">
              <Library aria-hidden className="size-4 shrink-0 text-dp-text-2" />
              <h2 className="text-sm font-medium @max-2xl/page:sr-only">{t.title}</h2>
            </span>
          )}
          <PanelTabsList look="line" aria-label={t.title} className="-mb-px border-b-0">
            {LIBRARY_SECTIONS.map(({ id }) => (
              <PanelTabsTrigger key={id} value={id} data-library-tab={id} className="h-10">
                {t.sections[id]}
              </PanelTabsTrigger>
            ))}
          </PanelTabsList>
          <div ref={setActions} data-section-actions className="ml-auto flex h-12 shrink-0 items-center gap-2" />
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

