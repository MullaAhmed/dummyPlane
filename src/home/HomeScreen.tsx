import { useEffect } from "react";
import { FolderPlus, LifeBuoy, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { agentsStore } from "@/agents/agentsStore";
import { toastError } from "@/lib/errorToast";
import { messages, useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { AccentButton, IconButton } from "@/shell/buttons";
import { shellMessages } from "@/shell/messages";
import { SearchField } from "@/shell/SearchField";
import { TitleBar } from "@/shell/TitleBar";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { UpdateChip } from "@/shell/UpdateDialog";
import { WaitingElsewhere } from "@/shell/WaitingElsewhere";
import { closeSettings, openSettings, useSettingsPage } from "@/settings/settingsStore";
import { projectsStore, useProjects } from "@/store/projects";
import { addProject } from "./addProject";
import { GettingStarted, gettingStartedShown, useHasAgent } from "./GettingStarted";
import { homeMessages } from "./messages";
import { ProjectCard } from "./ProjectCard";

/** Projects as glass cards under the title bar; a click opens one on its last workspace. */
export function HomeScreen() {
  const t = useMessages(homeMessages);
  const shell = useMessages(shellMessages);
  const projects = useProjects((s) => s.projects);
  const hasAgent = useHasAgent();
  const settingsOpen = useSettingsPage((s) => s.open);
  // "Getting started" holds the first steps: the empty list does not say it again under it.
  const guiding = gettingStartedShown(hasAgent, projects.length > 0);
  useEffect(() => {
    void projectsStore.getState().refresh();
    agentsStore
      .getState()
      .load()
      .catch((error: unknown) => toastError(messages(homeMessages).start.agentsFailed, { error }));
  }, []);

  return (
    <div className="dp-ambient flex h-screen w-screen flex-col">
      <TitleBar leading={<><span data-tauri-drag-region="" className="text-(length:--text-ui) font-medium text-dp-text">dummyPlane</span><WaitingElsewhere /></>} center={<SearchField />} trailing={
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
      <div className={cn("min-h-0 flex-1 overflow-auto", settingsOpen && "invisible")} inert={settingsOpen}>
        <div className="relative mx-auto max-w-5xl px-8 pb-12 pt-8">
          <header className="mb-6 flex items-center justify-between">
            <h1 className="text-2xl font-medium text-dp-text">{t.title}</h1>
            {/* The screen's one filled button: no CLI leads the install cards, so none takes it. */}
            <AccentButton onClick={() => void addProject()}>
              <FolderPlus /> {t.add}
            </AccentButton>
          </header>
          <GettingStarted hasProject={projects.length > 0} />
          {projects.length === 0 ? (
            !guiding && (
              <div data-no-projects className="mt-24 grid place-items-center gap-3 text-center">
                <p className="text-lg font-medium text-dp-text">{t.none}</p>
                <p className="max-w-sm text-sm text-dp-text-2">{t.noneHint}</p>
              </div>
            )
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
              {projects.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void showTroubleshooting()}
            className="mx-auto mt-10 flex gap-2 px-2 text-xs font-normal text-dp-text-2 hover:text-dp-text [&_svg]:text-dp-text-3"
          >
            <LifeBuoy /> {t.troubleshoot}
          </Button>
        </div>
      </div>
    </div>
  );
}
