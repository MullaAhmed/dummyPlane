import { Suspense, useCallback, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { Settings, X } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { EmptyState } from "@/components/EmptyState";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { gitWindowStore } from "@/git/gitWindowStore";
import { useMessages } from "@/i18n";
import { returnFocus, useOpener } from "@/lib/focusReturn";
import { reviewStore } from "@/review/reviewStore";
import { IconButton } from "@/shell/buttons";
import { CrashNotice } from "@/shell/CrashNotice";
import { FLOAT_INSET, LANE_TOP, TITLE_BAR_HEIGHT } from "@/shell/layout";
import { useWorkWindowPlace } from "@/shell/lane";
import { shellMessages } from "@/shell/messages";
import { useKeepToastsOff } from "@/shell/toastLift";
import { workspacesStore } from "@/store/workspaces";
import { settingsMessages } from "./messages";
import { SectionTitle } from "./parts";
import { SETTINGS_SECTIONS, settingsSection, type SettingsSection } from "./sections";
import { closeSettings, enterSettings, settingsPageStore, showSettingsSection, useSettingsPage } from "./settingsStore";

/**
 * A row of the section list: the menu's row (32 px, the UI step, an 8 px gap after a 16 px icon). The chosen one wears
 * the selection's tint; the fill snaps under the pointer and the arrows, as every row they sweep (docs/design-system.md, Motion).
 */
const SECTION_ROW =
  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-(length:--text-ui) text-dp-text-2 outline-none hover:bg-dp-hover hover:text-dp-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70 data-[state=active]:bg-dp-accent-soft data-[state=active]:text-dp-text data-[state=active]:dp-on-soft [&_svg]:size-4 [&_svg]:shrink-0";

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
 */
export function SettingsWorkspace() {
  const t = useMessages(settingsMessages);
  const place = useWorkWindowPlace();
  return (
    <div data-settings-workspace className="absolute inset-0 flex pb-3 pl-3 text-dp-text" style={{ paddingTop: LANE_TOP, paddingRight: place.right }}>
      <section data-settings-page aria-label={t.title} className="dp-glass-strong flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl">
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
          <Settings aria-hidden className="size-4 shrink-0 text-dp-text-2" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{t.title}</h2>
        </header>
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
  const place = useWorkWindowPlace();
  // What opened it (the gear menu's "All settings…", the palette, a link): Escape and Close give the keyboard back to it.
  const opener = useOpener();
  const frame = useRef<HTMLElement>(null);
  // A work window the toasts keep off (shell/toastLift.ts): spanning the work area, it sends them to the bottom band.
  const frameRef = useKeepToastsOff(frame);

  // Closed first, at once: what opened it may stand under it (the command bar's field, hidden while it is open).
  const dismiss = useCallback(() => {
    const surface = frame.current;
    flushSync(closeSettings);
    returnFocus(opener, surface) || returnFocus(document.querySelector<HTMLElement>("[data-settings-toggle]"), surface);
  }, [opener]);

  // Whatever gives the canvas the keyboard (Ctrl+Tab, Go to, a row of the Agents panel, Shift+Tab past the rail) closes
  // the page: nothing could be worked on under it. Not Excalidraw focusing its own container, which it does by itself.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest("[data-canvas-view]") && !target.matches(".excalidraw")) closeSettings();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  // Opened, it takes the keyboard: the chosen section's row. Not when something else took it meanwhile.
  useEffect(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== opener && !frame.current?.contains(active)) return;
    enterSettings(frame.current);
  }, [opener]);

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
      data-settings-page
      // Over the canvas: Go to agents that ask waits for it, as for a dialog (agents/followWaiting.ts). The tab does not.
      data-floating
      aria-label={t.title}
      className="dp-glass-strong absolute z-20 flex flex-col overflow-hidden rounded-xl text-dp-text"
      style={{ top: home ? TITLE_BAR_HEIGHT + FLOAT_INSET : LANE_TOP, bottom: FLOAT_INSET, left: FLOAT_INSET, right: home ? FLOAT_INSET : place.right }}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line pr-1.5 pl-3">
        <Settings aria-hidden className="size-4 shrink-0 text-dp-text-2" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{t.title}</h2>
        <IconButton label={t.close} onClick={dismiss}>
          <X />
        </IconButton>
      </header>
      <SettingsSections />
    </section>
  );
}

/** The sections listed down the left (`SETTINGS_SECTIONS`, `sections.tsx`), the chosen one's content on the right: the floating page's and the tab's alike. */
function SettingsSections() {
  const t = useMessages(settingsMessages);
  const current = settingsSection(useSettingsPage((s) => s.section));
  return (
    <TabsPrimitive.Root
      orientation="vertical"
      value={current.id}
      onValueChange={(next) => showSettingsSection(settingsSection(next as typeof current.id).id)}
      className="flex min-h-0 flex-1"
    >
      <TabsPrimitive.List aria-label={t.sectionList} className="flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-dp-line p-2">
        {SETTINGS_SECTIONS.map((section) => (
          <TabsPrimitive.Trigger key={section.id} value={section.id} data-section={section.id} className={SECTION_ROW}>
            <section.icon aria-hidden />
            <span className="min-w-0 truncate">{section.label(t)}</span>
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {SETTINGS_SECTIONS.map((section) => (
        // Radix gives the panel a tab stop: from the list, Tab reaches it, and its ring shows inside the page.
        <TabsPrimitive.Content
          key={section.id}
          value={section.id}
          data-section-content={section.id}
          className="flex min-w-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70"
        >
          <SectionBody section={section} />
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}

/** A section's content, laid out as its registry entry says; an error stays inside it, the list and the other sections usable. */
function SectionBody({ section }: { section: SettingsSection }) {
  const t = useMessages(settingsMessages);
  const loading = useMessages(shellMessages).loading;
  const Component = section.component;
  const label = section.label(t);
  const content = (
    <ErrorBoundary
      scope={t.sectionScope(label)}
      // In a form, the notice stands on the rows' edge: the column pads it. A full section has no column: it pads its own.
      fallback={(error, retry) => (
        <div className={section.layout === "full" ? "min-h-0 flex-1 p-4" : "min-h-0 flex-1"}>
          <CrashNotice error={error} retry={retry} compact />
        </div>
      )}
    >
      <Suspense fallback={<EmptyState grace>{loading}</EmptyState>}>
        <Component />
      </Suspense>
    </ErrorBoundary>
  );
  if (section.layout === "full") return content;
  // A form: the section's groups in a column under its name, the whole scrolling.
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex max-w-2xl flex-col gap-6 px-6 pt-5 pb-8">
        <SectionTitle>{label}</SectionTitle>
        {content}
      </div>
    </div>
  );
}
