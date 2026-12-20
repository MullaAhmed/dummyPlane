import { Check, ChevronDown, Folder, LayoutGrid, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toastError } from "@/lib/errorToast";
import { useMessages } from "@/i18n";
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

/**
 * "mk-webapp ⌄" in the title bar: every project, the home screen, closing the open project.
 * The projects keep the order of the home screen (the store's, by position): a list sorted by the last opening moved
 * every row each time one was opened, so no project was ever where it was a moment before. The open project is its own
 * row, ticked, with Close on it: closing acts on that project, so it sits on it, not among the rows that go elsewhere.
 * The row itself is an entry too (it stays there, the menu closes), before Close: the keyboard that opens the menu
 * lands on a row, never on Close, even when the open project is the first.
 */
export function ProjectPicker() {
  const t = useMessages(shellMessages).projectPicker;
  const projects = useProjects((s) => s.projects);
  const activeId = useProjects((s) => s.activeId);
  const active = projects.find((p) => p.id === activeId);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1 rounded-md px-2 text-(length:--text-ui) font-medium">
          <span className="max-w-48 truncate">{active?.name ?? t.project}</span>
          <ChevronDown className="text-dp-text-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={barMenuOffset(28)} className="w-80">
        {projects.map((project) =>
          project.id === activeId ? (
            // The open project: its row stays on it (the menu closes), its one action beside it.
            <DropdownMenuGroup key={project.id} data-open-project aria-label={t.openProject(project.name)} className="flex items-center gap-1">
              <DropdownMenuItem data-current-project aria-current="true" className="min-w-0 flex-1">
                <Check aria-hidden className="text-dp-accent-ink" />
                <ProjectLines project={project} open />
              </DropdownMenuItem>
              <DropdownMenuItem
                data-close-project
                // Its name says what it closes, and starts with its visible word (WCAG 2.5.3 label in name).
                aria-label={t.closeProject}
                onSelect={() => void projectsStore.getState().close().catch((error: unknown) => toastError(t.closeFailed, { error }))}
                className="min-h-7 shrink-0 gap-1 border border-dp-line px-2 py-0.5 text-xs text-dp-text-2"
              >
                <X className="size-3.5" />
                {t.close}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          ) : (
            <GreyedItem
              key={project.id}
              why={project.missing ? t.folderMissing : null}
              onSelect={() => void projectsStore.getState().open(project.id).catch((error: unknown) => toastError(t.openFailed, { error }))}
            >
              <Folder />
              <ProjectLines project={project} />
            </GreyedItem>
          ),
        )}
        {projects.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => projectsStore.getState().goHome()}>
          <LayoutGrid />
          {t.allProjects}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
