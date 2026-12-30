import { useId, useRef, useState } from "react";
import { CircleAlert, Ellipsis } from "lucide-react";
import { open } from "@/host";
import { toastError } from "@/lib/errorToast";
import { ICONS } from "@/commands/icons";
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
import { AGENTS } from "@/agents/catalog";
import { AgentMark } from "@/agents/marks/AgentMark";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { wordInk } from "@/nodes/terminal/pill";
import { projectsStore, type Project } from "@/store/projects";
import type { HomeAgent } from "./homeView";
import { homeMessages } from "./messages";
import { goToAgent } from "./NeedsYou";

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

/** A card lists this many agents; the rest are one line, so that one busy project does not take the page. */
const LISTED = 6;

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

/**
 * A project of the home screen with its live agents. `agents`: those Home has read that do not stand in its list of who
 * needs the person; `above`: how many of this project do; `unread`: live agents known by their count alone.
 */
export function ProjectCard({ project, agents = [], above = 0, unread = 0, unreadWaiting = 0 }: { project: Project; agents?: readonly HomeAgent[]; above?: number; unread?: number; unreadWaiting?: number }) {
  const t = useMessages(homeMessages).card;
  const more = useMessages(homeMessages).agents;
  const listed = agents.slice(0, LISTED);
  const rest = agents.length - listed.length + unread;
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
        "group relative rounded-xl border border-dp-line bg-dp-card p-4 transition-[color,background-color,border-color] duration-(--dp-dur-fast) ease-(--dp-ease-out)",
        openable && "cursor-pointer hover:bg-dp-hover",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {editing ? (
            <>
              <Input
                autoFocus
                aria-label={t.nameField}
                defaultValue={project.name}
                className="relative z-10 h-7 w-full"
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
              <span className="block truncate font-medium text-dp-text">{project.name}</span>
              {/* Above the stretched layer, so its full text shows on hover; a click on it still opens the project. */}
              <span id={`${ids}-path`} aria-hidden className="relative z-10 flex font-mono text-xs text-dp-text-2" title={project.path}>
                <CardPath path={project.path} />
              </span>
            </button>
          )}
        </div>
        {/* One cell at the corner: when it was last opened, and on hover or with the keyboard in the card, its menu. */}
        <div className="grid shrink-0 items-start justify-items-end">
          {!editing && (
            // Out of the name's button: the button is named after the project alone.
            <p data-opened className="pointer-events-none text-xs leading-6 whitespace-nowrap text-dp-text-2 tabular-nums [grid-area:1/1] group-focus-within:opacity-0 group-hover:opacity-0">
              {project.workspaceCount > 1 && !project.missing && (
                <>
                  <Figures text={t.workspaces(project.workspaceCount)} />
                  {" · "}
                </>
              )}
              <Figures text={formatAgo(project.lastOpenedAt)} />
            </p>
          )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t.actions}
              className="relative z-10 text-dp-text-2 opacity-0 transition-[color,background-color,opacity,scale] [grid-area:1/1] hover:text-dp-text group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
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
                <ICONS.rename />
                {t.rename}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => void relocate(project).catch(fail("changeFailed"))}>
              <ICONS.inFolder />
              {t.changeFolder}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => void remove(project).catch(fail("removeFailed"))}>
              <ICONS.removeFromList />
              {t.removeFromList}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        </div>
      </div>
      <div data-facts className="mt-3 border-t border-dp-line pt-2 text-xs text-dp-text-2">
        {project.missing ? (
          <div className="flex items-center justify-between gap-3">
            <p id={`${ids}-missing`} className="flex items-center gap-1.5 text-dp-danger">
              <CircleAlert className="size-3.5 shrink-0" aria-hidden />
              {t.missing}
            </p>
            {/* The menu's own action, in sight: a folder that moved is put right in one press. */}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-change-folder
              onClick={() => void relocate(project).catch(fail("changeFailed"))}
              className="relative z-10 -mr-2 px-2 font-medium text-dp-text-2 hover:text-dp-text"
            >
              {t.changeFolder}
            </Button>
          </div>
        ) : null}
        {listed.length > 0 && (
          <ul data-agents className="relative z-10 -mx-2">
            {listed.map((agent) => (
              <li key={agent.id}>
                <button
                  type="button"
                  data-agent={agent.id}
                  onClick={() => goToAgent(agent)}
                  className="flex h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-(length:--text-ui) outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70"
                >
                  <StatusDot state={DOT_OF_TONE[agent.tone]} />
                  <AgentMark agent={agent.cli} className="size-3.5 shrink-0" />
                  <span className="sr-only">{AGENTS[agent.cli].label}</span>
                  <span className="max-w-[40%] shrink-0 truncate font-medium text-dp-text">{agent.name}</span>
                  <span data-task className="min-w-0 flex-1 truncate text-dp-text-2" title={agent.task || undefined}>
                    {agent.task}
                  </span>
                  <span className={cn("shrink-0 text-xs whitespace-nowrap", wordInk(agent.tone))}>{agent.label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {rest > 0 && !project.missing && (
          <button
            type="button"
            data-more
            onClick={openProject}
            className="relative z-10 -mx-2 flex h-7 cursor-pointer items-center rounded-md px-2 text-xs text-dp-text-2 outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70"
          >
            {/* One line of text in the flex box: its figures keep the spaces beside them. */}
            <span>
              <Figures text={more.more(rest)} />
              {unreadWaiting > 0 && (
                <span data-more-waiting className="text-dp-wait">
                  {", "}
                  <Figures text={more.waiting(unreadWaiting)} />
                </span>
              )}
            </span>
          </button>
        )}
        {!project.missing && (above > 0 || (listed.length === 0 && rest === 0)) && (
          <p data-live className="flex h-7 items-center">
            {above > 0 ? (
              <span>
                <Figures text={more.above(above)} />
              </span>
            ) : (
              t.noLive
            )}
          </p>
        )}
      </div>
    </div>
  );
}
