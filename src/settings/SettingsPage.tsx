import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ArrowUpRight, Library, Settings, X, type LucideIcon } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { gitWindowStore } from "@/git/gitWindowStore";
import { useMessages } from "@/i18n";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { libraryPageMessages } from "@/libraryPage/messages";
import { returnFocus, useOpener } from "@/lib/focusReturn";
import { cn } from "@/lib/utils";
import { reviewStore } from "@/review/reviewStore";
import { IconButton } from "@/shell/buttons";
import { CrashNotice } from "@/shell/CrashNotice";
import { DOCK_RIGHT, DOCK_TOP, laneInDock } from "@/shell/layout";
import { useWorkWindowPlace } from "@/shell/lane";
import { shellMessages } from "@/shell/messages";
import { useKeepToastsOff } from "@/shell/toastLift";
import { workspacesStore } from "@/store/workspaces";
import { settingsMessages } from "./messages";
import { FORM_COLUMN, FORM_PAGE, HeadActions, ListRow, PAGE_EDGE, PAGE_WIDTH, SectionHeader } from "./parts";
import { SETTINGS_SECTIONS, settingsSection, type SettingsSection } from "./sections";
import { SettingsSearch } from "./SettingsSearch";
import { closeSettings, enterSettings, settingsPageStore, showSettingsSection, useSettingsPage } from "./settingsStore";

/**
 * Where the floating Settings page lives in the project view, for Settings with no project open, or when the project's
 * tab could not open (`SettingsWorkspace` is the tab): it closes when the project closes or another workspace tab is
 * shown, and it shares the work windows' place with the review panel and the git window: the one opened last stays.
 * `home`: on the home screen, which has no tab strip nor rail: the page starts under the title bar and spans the window,
 * and the home screen is hidden beneath it (`HomeScreen`), so no cut sliver of it shows above or beside the page (audit 3 F-69).
 */
export function SettingsHost({ home = false }: { home?: boolean }) {
  const open = useSettingsPage((s) => s.open);
  useEffect(() => {
    const stops = [
      settingsPageStore.subscribe((s, before) => {
        if (!s.open || before.open) return;
        gitWindowStore.getState().close();
        reviewStore.getState().close();
      }),
      gitWindowStore.subscribe((s, before) => {
        if (s.path !== null && before.path === null) closeSettings();
      }),
      reviewStore.subscribe((s, before) => {
        if (s.nodeId !== null && before.nodeId === null) closeSettings();
      }),
      workspacesStore.subscribe((s, before) => {
        if (s.activeId !== before.activeId) closeSettings();
      }),
    ];
    return () => {
      stops.forEach((stop) => stop());
      closeSettings();
    };
  }, []);
  return open ? <SettingsPage home={home} /> : null;
}

/**
 * The project's Settings tab: a workspace tab as the Notes one is, created the first time Settings is opened in the
 * project and selected after (`openSettings`). It stands as the Notes page does, under the bars, left of the activity
 * rail or of an occupied lane where it fits (shell/layout.ts). It closes from the tab strip, as every tab does. Opened,
 * it takes the keyboard (`openSettings` waits for it to be drawn); shown from the tab strip, it leaves it there.
 * No bar of its own over the sections: the tab already says "Settings", and the bar held nothing else (the Settings
 * audit of 2026-12-11, NAV-04); the floating page keeps one, for its Close.
 */
export function SettingsWorkspace() {
  const t = useMessages(settingsMessages);
  const lane = laneInDock(useWorkWindowPlace());
  return (
    <div data-settings-workspace className="flex min-w-0 flex-1 text-dp-text" style={{ paddingRight: lane }}>
      <section data-settings-page aria-label={t.title} className={cn("flex min-w-0 flex-1 flex-col overflow-hidden", lane > 0 && "border-r border-dp-line")}>
        <SettingsSections />
      </section>
    </div>
  );
}

/**
 * The floating Settings page: the sections listed down the left, the chosen one's content on the right (`SettingsSections`).
 * It stands where the Notes page does, the whole work area under the bars, on the work windows' layer (shell/layout.ts):
 * beside an occupied lane where it fits, under it otherwise. Escape, or Close, gives the keyboard back to what opened it.
 */
export function SettingsPage({ home = false }: { home?: boolean }) {
  const t = useMessages(settingsMessages);
  return (
    <FloatingPage data-settings-page="" title={t.title} icon={Settings} closeLabel={t.close} close={closeSettings} enter={enterSettings} home={home}>
      <SettingsSections />
    </FloatingPage>
  );
}

/** What a page that floats over Home, or over a project whose tab could not open, does alike: Settings and the Library. */
export function FloatingPage({ title, icon: Icon, closeLabel, close, enter, home, className, children, ...data }: {
  title: string;
  icon: LucideIcon;
  closeLabel: string;
  close: () => void;
  /** Gives the page the keyboard. */
  enter: (page: HTMLElement | null) => void;
  home: boolean;
  className?: string;
  children: ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const place = useWorkWindowPlace();
  // What opened it (the gear menu's "Settings", the palette, a link): Escape and Close give the keyboard back to it.
  const opener = useOpener();
  const frame = useRef<HTMLElement>(null);
  // A work window the toasts keep off (shell/toastLift.ts): spanning the work area, it sends them to the bottom band.
  const frameRef = useKeepToastsOff(frame);

  // Closed first, at once: what opened it may stand under it (the command bar's field, hidden while it is open).
  const dismiss = useCallback(() => {
    const surface = frame.current;
    flushSync(close);
    returnFocus(opener, surface) || returnFocus(document.querySelector<HTMLElement>("[data-settings-toggle]"), surface);
  }, [opener, close]);

  // Whatever gives the canvas the keyboard (Ctrl+Tab, Go to, a row of the Agents panel, Shift+Tab past the rail) closes
  // the page: nothing could be worked on under it. Not Excalidraw focusing its own container, which it does by itself.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest("[data-canvas-view]") && !target.matches(".excalidraw")) close();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [close]);

  // Opened, it takes the keyboard: the chosen section's row. Not when something else took it meanwhile.
  useEffect(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== opener && !frame.current?.contains(active)) return;
    enter(frame.current);
  }, [opener, enter]);

  useEffect(() => {
    // An Escape a menu, a dialog or a field already used is theirs, as in the git window.
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable === true;
      if (e.key === "Escape" && !e.defaultPrevented && !typing) dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismiss]);

  return (
    <section
      ref={frameRef}
      {...data}
      // Over the canvas: Go to agents that ask waits for it, as for a dialog (agents/followWaiting.ts). The tab does not.
      data-floating
      aria-label={title}
      // In the docked frame's place, edge to edge under the flush bar: over a project, left of the rail or of an occupied lane.
      className={cn("dp-glass-strong absolute z-20 flex flex-col overflow-hidden rounded-none border-0 text-dp-text", className)}
      style={{ top: DOCK_TOP, bottom: 0, left: 0, right: home ? 0 : DOCK_RIGHT + laneInDock(place) }}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line pr-1.5 pl-3">
        <Icon aria-hidden className="size-4 shrink-0 text-dp-text-2" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h2>
        <IconButton label={closeLabel} onClick={dismiss}>
          <X />
        </IconButton>
      </header>
      {children}
    </section>
  );
}

/** The sections listed down the left (`SETTINGS_SECTIONS`, `sections.tsx`), the chosen one's content on the right: the floating page's and the tab's alike. */
function SettingsSections() {
  const t = useMessages(settingsMessages);
  const library = useMessages(libraryPageMessages);
  const current = settingsSection(useSettingsPage((s) => s.section));
  return (
    <TabsPrimitive.Root
      orientation="vertical"
      value={current.id}
      onValueChange={(next) => showSettingsSection(settingsSection(next as typeof current.id).id)}
      className="flex min-h-0 flex-1"
    >
      <div className="flex w-52 shrink-0 flex-col gap-2 overflow-y-auto border-r border-dp-line p-2">
      <SettingsSearch>
      <TabsPrimitive.List
        aria-label={t.sectionList}
        // No stop of its own, which drew no ring: Tab lands on the chosen row, and the arrows walk from there.
        tabIndex={-1}
        className="flex shrink-0 flex-col gap-0.5">
        {SETTINGS_SECTIONS.map((section) => (
          // The list's row is the one every list of the page uses (`ListRow`); Radix makes it a tab.
          <TabsPrimitive.Trigger key={section.id} value={section.id} asChild>
            <ListRow data-section={section.id} tabIndex={section.id === current.id ? 0 : -1} chosen={section.id === current.id} icon={section.icon} name={section.label(t)} />
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      </SettingsSearch>
      {/* No section of its own: what an agent starts from is browsed and edited in one place, the Library's page. */}
      <div className="border-t border-dp-line pt-2">
        <ListRow data-to-library="" chosen={false} icon={Library} name={library.title} summary={library.settingsHint} nameAside={<ArrowUpRight className="text-dp-text-3" />} onClick={() => openLibrary()} />
      </div>
      </div>
      {SETTINGS_SECTIONS.map((section) => (
        // No tab stop of its own (Radix gives a panel one, for a panel with nothing to focus in it): every section holds
        // controls, so from the list Tab goes to the first of them, not to a ring round half the window that does
        // nothing (the Settings audit of 2026-12-11, A11Y-01).
        <TabsPrimitive.Content key={section.id} value={section.id} data-section-content={section.id} tabIndex={-1} className={cn("@container/page flex min-w-0 flex-1 flex-col outline-none", PAGE_WIDTH[section.width])}>
          <SectionBody section={section} />
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}

/** A section: its head, then its content laid out as its registry entry says; an error stays inside it, the list and the other sections usable. */
function SectionBody({ section }: { section: SettingsSection }) {
  const t = useMessages(settingsMessages);
  const loading = useMessages(shellMessages).loading;
  const Component = section.component;
  const label = section.label(t);
  // Where the head takes the section's own action (`SectionActions`): known once the head is drawn.
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const content = (
    <ErrorBoundary
      scope={t.sectionScope(label)}
      // In a form, the column pads the notice. A full section has no column: it takes the page's edge itself.
      fallback={(error, retry) => (
        <div className={cn("min-h-0 flex-1", section.layout === "full" && PAGE_EDGE)}>
          <CrashNotice error={error} retry={retry} compact />
        </div>
      )}
    >
      <Suspense fallback={<EmptyState grace>{loading}</EmptyState>}>
        <Component />
      </Suspense>
    </ErrorBoundary>
  );
  // The head is the page's, the same for every section: its name, its line and its action, over whatever the section lays out.
  const header = <SectionHeader title={label} description={section.description?.(t)} actionsRef={setActions} />;
  return (
    <HeadActions.Provider value={actions}>
      {header}
      {section.layout === "full" ? (
        content
      ) : (
        // A form: the section's groups one under the other, scrolling under the head.
        <div className={FORM_PAGE}>
          <div className={FORM_COLUMN}>{content}</div>
        </div>
      )}
    </HeadActions.Provider>
  );
}
