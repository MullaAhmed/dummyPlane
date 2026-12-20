import { useId, useRef, useState } from "react";
import { CircleAlert, Ellipsis } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { toastError } from "@/lib/errorToast";
import { confirmAction } from "@/components/confirm";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { messages, useMessages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { useActivities } from "@/store/agentActivity";
import { projectsStore, type Project } from "@/store/projects";
import type { Tally } from "./homeView";
import { liveTally } from "./liveAgents";
import { homeMessages } from "./messages";

type Failure = "openFailed" | "renameFailed" | "changeFailed" | "removeFailed";

const fail = (what: Failure) => (error: unknown) => toastError(messages(homeMessages).card[what], { error });

async function relocate(project: Project) {
  const picked = await open({ directory: true, defaultPath: project.path, title: messages(homeMessages).card.newFolder });
  if (typeof picked === "string") await projectsStore.getState().relocate(project.id, picked);
}

async function remove(project: Project) {
  const t = messages(homeMessages).card;
  const confirmed = await confirmAction({ title: t.removeTitle(project.name), description: t.removeConfirm, confirm: t.removeOk, cancel: t.cancel, destructive: true });
  if (confirmed) await projectsStore.getState().remove(project.id);
}

/** The states a card counts, the one to look at first leading, each with its mark. */
const KINDS = [
  { kind: "waiting", dot: "waiting" },
  { kind: "working", dot: "working" },
  { kind: "ready", dot: "idle" },
] as const;

/**
 * A path on one line, cut in its middle: it starts where the name over it starts, and its last folder, which tells
 * projects apart, stays whole.
 */
function CardPath({ path }: { path: string }) {
  const last = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const at = last > 0 ? last : 0;
  return (
    <span data-card-path className="flex min-w-0 flex-1 whitespace-pre">
      {/* The head gives way long before the last folder does. */}
      <span className="min-w-0 shrink-[9999] truncate">{path.slice(0, at)}</span>
      <span className="min-w-0 truncate">{path.slice(at)}</span>
    </span>
  );
}

/** A project of the home screen. `tally`: what Home read of its live agents; alone, the card reads the project's own count. */
export function ProjectCard({ project, tally }: { project: Project; tally?: Tally }) {
  const t = useMessages(homeMessages).card;
  const activities = useActivities();
  const counted = tally ?? liveTally(project.liveAgents, project.liveAgentIds, activities);
  const states = KINDS.filter(({ kind }) => counted[kind] > 0);
  const [editing, setEditing] = useState(false);
  const ids = useId();
  const renaming = useRef(false);
  const openable = !project.missing && !editing;
  const openProject = () => {
    if (openable) void projectsStore.getState().open(project.id).catch(fail("openFailed"));
  };

  return (
    // The card opens through its name, a real button stretched over it (its ::after): the actions menu and the
    // name field sit above that layer as its siblings, never inside a button, which could not hold them.
    <div
      data-project-card
      className={cn(
        "dp-glass-strong group relative rounded-xl p-4 transition-[color,background-color,border-color] duration-(--dp-dur-fast) ease-(--dp-ease-out)",
        openable && "cursor-pointer hover:bg-dp-hover",
      )}
    >
      <div className="mb-3 flex items-start gap-3">
        {/* The project's own mark, its first letter, on a surface step: every card had the same folder, which told none apart. */}
        <div data-project-mark aria-hidden className="grid size-9 shrink-0 place-items-center rounded-md bg-dp-hover text-(length:--text-ui) font-medium text-dp-text-2 uppercase select-none">
          {[...project.name.trim()][0] ?? "?"}
        </div>
        <div className="min-w-0 flex-1">
          {editing ? (
            <>
              <Input
                autoFocus
                aria-label={t.nameField}
                defaultValue={project.name}
                className="relative z-10 mr-7 h-7 w-[calc(100%-1.75rem)]"
                onBlur={(e) => {
                  void projectsStore.getState().rename(project.id, e.currentTarget.value).catch(fail("renameFailed"));
                  setEditing(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") setEditing(false);
                }}
              />
              <p className="flex font-mono text-xs text-dp-text-2">
                <CardPath path={project.path} />
              </p>
            </>
          ) : (
            <button
              type="button"
              data-open-project
              onClick={openProject}
              // A missing folder: the card stays in the list, says why it does not open, and does nothing.
              aria-disabled={project.missing || undefined}
              aria-describedby={project.missing ? `${ids}-path ${ids}-missing` : `${ids}-path`}
              className={cn(
                "block w-full min-w-0 text-left outline-none",
                "after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-dp-accent/70",
                project.missing ? "cursor-default" : "cursor-pointer",
              )}
            >
              <span className="block truncate pr-7 font-medium text-dp-text">{project.name}</span>
              {/* Above the stretched layer, so its full text shows on hover; a click on it still opens the project. */}
              <span id={`${ids}-path`} aria-hidden className="relative z-10 flex font-mono text-xs text-dp-text-2" title={project.path}>
                <CardPath path={project.path} />
              </span>
            </button>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t.actions}
              // Out of the row, in the card's corner beside the name: the path under it has the card's whole width.
              className="absolute top-3 right-3 z-10 text-dp-text-2 opacity-0 transition-[color,background-color,opacity,scale] hover:text-dp-text focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          {/* Rename gives the keyboard to the name field: focus coming back to ⋯ would blur it and end the rename. */}
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(e) => {
              if (renaming.current) e.preventDefault();
              renaming.current = false;
            }}
          >
            {!project.missing && (
              <DropdownMenuItem
                // After the menu has let the keyboard go: while its focus trap holds, the field would lose focus and close.
                onSelect={() => {
                  renaming.current = true;
                  requestAnimationFrame(() => setEditing(true));
                }}
              >
                {t.rename}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void relocate(project).catch(fail("changeFailed"))}>
              {t.changeFolder}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => void remove(project).catch(fail("removeFailed"))}>
              {t.removeFromList}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {/* Two lines of facts, so neither is cut: what its live agents do, then its workspaces and when it was last opened. */}
      <div data-facts className="flex flex-col gap-1.5 text-xs text-dp-text-2 tabular-nums">
        {project.missing ? (
          <p id={`${ids}-missing`} className="flex items-center gap-1.5 text-dp-danger">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            {t.missing}
          </p>
        ) : (
          <p data-live className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {states.length === 0 && t.noLive}
            {states.map(({ kind, dot }) => (
              <span key={kind} className="flex items-center gap-1.5 whitespace-nowrap">
                <StatusDot state={dot} />
                <span>
                  <Figures text={t.inState(counted[kind], kind)} />
                </span>
              </span>
            ))}
          </p>
        )}
        <p className="flex items-center justify-between gap-3 whitespace-nowrap">
          {project.missing ? (
            // The menu's own action, where the workspaces stand: a folder that moved is put right in one press.
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-change-folder
              onClick={() => void relocate(project).catch(fail("changeFailed"))}
              className="relative z-10 -mx-2 -my-1 px-2 font-medium text-dp-text-2 hover:text-dp-text"
            >
              {t.changeFolder}
            </Button>
          ) : (
            <span>
              <Figures text={t.workspaces(project.workspaceCount)} />
            </span>
          )}
          <span>
            <Figures text={formatAgo(project.lastOpenedAt)} />
          </span>
        </p>
      </div>
    </div>
  );
}
