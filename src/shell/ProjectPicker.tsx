import { Check, ChevronDown, Folder, FolderPlus, LayoutGrid } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { addProject } from "@/home/addProject";
import { toastError } from "@/lib/errorToast";
import { useMessages } from "@/i18n";
import { missionWorks } from "@/agents/agentState";
import { liveTally } from "@/home/liveAgents";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { useActivities, type AgentActivity } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import { projectsStore, useProjects, type Project } from "@/store/projects";
import { GreyedItem } from "@/menus/GreyedItem";
import { barMenuOffset } from "./layout";
import { shellMessages } from "./messages";

/** A project's two lines: its name, its folder under it. */
function ProjectLines({ project, open }: { project: Project; open?: boolean }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className={open ? "truncate font-medium" : "truncate"}>{project.name}</span>
      <span data-path className="truncate font-mono text-xs text-dp-text-3">
        {project.path}
      </span>
    </span>
  );
}

/** How many of a project's agents are at work, at its row's end; nothing while none is. */
function WorkingAgents({ project, activities }: { project: Project; activities: Readonly<Record<string, AgentActivity | undefined>> }) {
  const t = useMessages(shellMessages).projectPicker;
  const nodes = useNodes((s) => s.nodes);
  // A Fleet at rest whose mission works is at work, as the panel reads it.
  const fleets = (project.liveAgentIds ?? []).filter((id) => missionWorks(nodes[id]) && !["working", "waiting"].includes(activities[id]?.activity ?? "")).length;
  const working = liveTally(project.liveAgents, project.liveAgentIds, activities).working + fleets;
  if (working === 0) return null;
  return (
    <span data-working className="ml-auto flex shrink-0 items-center gap-1.5 pl-2 font-mono text-xs text-dp-text-2 tabular-nums">
      <StatusDot state="working" />
      <span aria-hidden>{working}</span>
      <span className="sr-only">{t.working(working)}</span>
    </span>
  );
}

/**
 * "mk-webapp ⌄" in the title bar: every project, each with how many of its agents are at work, and the home screen.
 * The projects keep the order of the home screen (the store's, by position): a list sorted by the last opening moved
 * every row each time one was opened, so no project was ever where it was a moment before. The open project is its own
 * row, ticked: picking it leaves it open. Closing it is the palette's (Close project).
 */
export function ProjectPicker() {
  const t = useMessages(shellMessages).projectPicker;
  const projects = useProjects((s) => s.projects);
  const activeId = useProjects((s) => s.activeId);
  const active = projects.find((p) => p.id === activeId);
  const activities = useActivities();

  return (
    // Opened, the list is read again: which agents run in each project is Rust's to say.
    <DropdownMenu onOpenChange={(open) => open && void projectsStore.getState().refresh()}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1 rounded-md px-2 text-(length:--text-ui) font-medium">
          <span className="max-w-48 truncate">{active?.name ?? t.project}</span>
          <ChevronDown className="text-dp-text-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={barMenuOffset(28)} className="w-80">
        {projects.map((project) =>
          project.id === activeId ? (
            // The open project: picking its row only closes the menu.
            <DropdownMenuItem key={project.id} data-current-project aria-current="true">
              <Check aria-hidden className="text-dp-accent-ink" />
              <ProjectLines project={project} open />
              <WorkingAgents project={project} activities={activities} />
            </DropdownMenuItem>
          ) : (
            <GreyedItem
              key={project.id}
              why={project.missing ? t.folderMissing : null}
              onSelect={() => void projectsStore.getState().open(project.id).catch((error: unknown) => toastError(t.openFailed, { error }))}
            >
              <Folder />
              <ProjectLines project={project} />
              <WorkingAgents project={project} activities={activities} />
            </GreyedItem>
          ),
        )}
        {projects.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => projectsStore.getState().goHome()}>
          <LayoutGrid />
          {t.allProjects}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void addProject()}>
          <FolderPlus />
          {t.add}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
