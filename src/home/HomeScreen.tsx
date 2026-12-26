import { useEffect, useId } from "react";
import { FolderPlus, LifeBuoy, Settings } from "lucide-react";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import { agentsStore } from "@/agents/agentsStore";
import { toastError } from "@/lib/errorToast";
import { messages, useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { useNotifications } from "@/notifications/store";
import { IconButton } from "@/shell/buttons";
import { useLibraryPage } from "@/libraryPage/libraryPageStore";
import { shellMessages } from "@/shell/messages";
import { SearchField } from "@/shell/SearchField";
import { TitleBar } from "@/shell/TitleBar";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { UpdateChip } from "@/shell/UpdateDialog";
import { closeSettings, openSettings, useSettingsPage } from "@/settings/settingsStore";
import { useNodes } from "@/store/nodes";
import { projectsStore, useProjects } from "@/store/projects";
import { usePlanLimits } from "@/usage/planLimits";
import { currentLimit, limitTone } from "@/usage/usage";
import { addProject } from "./addProject";
import { GettingStarted, useHasAgent } from "./GettingStarted";
import { DoneTodayCard } from "./HomeCards";
import { finishedToday } from "./homeView";
import { homeMessages } from "./messages";
import { NeedsYou } from "./NeedsYou";
import { ProjectCard } from "./ProjectCard";
import { SetUpCard, useSetUp } from "./SetUpCard";
import { useHomeView } from "./useHome";

/**
 * One even veil of the ground's own colour between a picture and the whole page, so that the words on the ground hold
 * 4.5:1 over its worst patch (black under Calm, white under Expressive). `--veil-at` is the share of the ground's colour
 * that takes; what Dim already lays is taken off it, so a strong Dim leaves no veil. Over a plain ground it is nothing:
 * the colour over itself.
 */
function Veil() {
  return (
    <div
      aria-hidden
      data-home-veil
      className="pointer-events-none fixed inset-0 -z-[1] [--veil-at:0.61] [[data-palette=calm]_&]:[--veil-at:0.71]"
      style={{ backgroundColor: "color-mix(in srgb, var(--dp-canvas) calc(max(0, (var(--veil-at) - var(--dp-ground-dim)) / (1 - var(--dp-ground-dim))) * 100%), transparent)" }}
    />
  );
}

/** The week's limit, said at the foot only once it is high: an unknown or a low one says nothing. */
function WeekLine() {
  const t = useMessages(homeMessages).week;
  const limit = usePlanLimits()?.sevenDay;
  const now = Date.now();
  const week = limit ? currentLimit(limit, now) : null;
  if (!week || limitTone(week.usedPercent) === "ok") return null;
  return (
    <p data-home-week className="text-xs text-dp-text">
      <Figures text={[t.used(Math.round(week.usedPercent)), week.resetsAt !== null && t.resets(formatClock(week.resetsAt, now))].filter(Boolean).join(" · ")} />
    </p>
  );
}

/**
 * Who needs the person, then the projects with their live agents, then what finished and what is left to set up, each
 * only when it has something to say. With nobody waiting the projects lead.
 */
export function HomeScreen() {
  const t = useMessages(homeMessages);
  const shell = useMessages(shellMessages);
  const projects = useProjects((s) => s.projects);
  const hasAgent = useHasAgent();
  const settingsOpen = useSettingsPage((s) => s.open);
  const libraryOpen = useLibraryPage((s) => s.open);
  const covered = settingsOpen || libraryOpen;
  const view = useHomeView();
  const setUp = useSetUp(hasAgent);
  const now = useNow(15_000);
  const entries = useNotifications((s) => s.entries);
  const nodes = useNodes((s) => s.nodes);
  const finishes = finishedToday(entries, nodes, projects, now);
  const needs = view.needsYou;
  const heading = useId();
  const none = projects.length === 0;
  useEffect(() => {
    void projectsStore.getState().refresh();
    agentsStore
      .getState()
      .load()
      .catch((error: unknown) => toastError(messages(homeMessages).start.agentsFailed, { error }));
  }, []);

  return (
    <div className="dp-ambient flex h-screen w-screen flex-col">
      <Veil />
      <TitleBar leading={<span data-tauri-drag-region="" className="text-(length:--text-ui) font-medium text-dp-text">dummyPlane</span>} center={<SearchField />} trailing={
          <>
            <UpdateChip />
            {/* The way into Settings by the pointer: Home has no rail, and Ctrl+, was the only way in (the Settings audit of
                2026-12-11, NAV-01). The gear of the rail, here in the title bar: it opens the floating page, closes it when it
                is open, and is where the page gives the keyboard back. */}
            <IconButton
              data-settings-toggle
              label={shell.activityRail.settings}
              aria-expanded={settingsOpen}
              onClick={() => (settingsOpen ? closeSettings() : void openSettings())}
              className={cn(settingsOpen && "bg-dp-hover text-dp-text")}
            >
              <Settings />
            </IconButton>
          </>
        }
      />
      {/* The scroller starts below the title bar: scrolled cards never slide under it. */}
      {/* Settings opened from here stands over the page: the page is hidden under it, so no cut sliver of it shows around the card (audit 3 F-69). */}
      <div className={cn("min-h-0 flex-1 overflow-auto", covered && "invisible")} inert={covered}>
        <div className="relative mx-auto max-w-6xl px-8 pb-12 pt-8">
          <header className="mb-4 flex items-center justify-between gap-4">
            <h1 id={heading} data-home-title className="min-w-0 text-2xl font-medium text-dp-text">
              {needs.length > 0 ? <Figures text={t.needs.title(needs.length)} /> : t.title}
            </h1>
            {/* With no project it is the first step of "Getting started", the page's filled button; else a quiet one here. */}
            {!none && (
              <Button type="button" variant="secondary" size="sm" data-add-project onClick={() => void addProject()} className="[[data-ground=image]_&]:bg-dp-surface">
                <FolderPlus /> {t.add}
              </Button>
            )}
          </header>
          {needs.length > 0 && (
            <>
              <NeedsYou agents={needs} several={projects.length > 1} labelledBy={heading} />
              <h2 className="mt-8 mb-3 text-base font-medium text-dp-text">{t.title}</h2>
            </>
          )}
          <GettingStarted hasProject={!none} />
          {!none && (
            // Two columns from a window of 1100 px up, so that the grid's edges are the list's own.
            <div data-projects className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,28rem),1fr))] items-start gap-4">
              {projects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  agents={view.live.filter((a) => a.projectId === project.id && !a.needsYou)}
                  above={needs.filter((a) => a.projectId === project.id).length}
                  unread={view.unread.find((u) => u.projectId === project.id)?.count ?? 0}
                  unreadWaiting={view.unread.find((u) => u.projectId === project.id)?.waiting ?? 0}
                />
              ))}
            </div>
          )}
          {(finishes.length > 0 || setUp) && (
            <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,28rem),1fr))] items-start gap-4">
              {finishes.length > 0 && <DoneTodayCard finishes={finishes} />}
              {setUp && <SetUpCard setUp={setUp} />}
            </div>
          )}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void showTroubleshooting()}
            className="-ml-2 flex gap-2 px-2 text-xs font-normal text-dp-text [&_svg]:text-dp-text-2"
          >
            <LifeBuoy /> {t.troubleshoot}
          </Button>
            <WeekLine />
          </div>
        </div>
      </div>
    </div>
  );
}
