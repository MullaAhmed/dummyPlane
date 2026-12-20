import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BookOpen, Code2, Folder, LayoutPanelTop, Plus, Settings, X } from "lucide-react";
import { toastError } from "@/lib/errorToast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useUiRequest } from "@/commands/uiRequests";
import { useWorkspaceWorkingAgents } from "@/agents/agentCounts";
import { folderName, launchFolderStore, pickFolder } from "@/agents/launchFolder";
import { messages, useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useProjects } from "@/store/projects";
import { useRunningCount } from "@/store/running";
import { ownFolder } from "@/store/workspaceFolder";
import { canRemove as removable, isCanvas, isCode, isNotes, isOutput, isSettings, useWorkspaces, workspacesStore, type Workspace } from "@/store/workspaces";
import { GreyedItem } from "@/menus/GreyedItem";
import { HintedButton, IconButton } from "./buttons";
import { FLOAT_INSET, TABS_HEIGHT } from "./layout";
import { shellMessages } from "./messages";
import { exportCurrentPng, exportCurrentScene, importIntoScene } from "./sceneActions";
import { removeWorkspace } from "./workspaceActions";

type Failure = "renameFailed" | "deleteFailed" | "createFailed" | "folderFailed";

const fail = (what: Failure) => (error: unknown) => {
  const t = messages(shellMessages);
  toastError(t.tabs[what], { error });
};

/** The tab being dragged (a drag stays inside this row). */
let dragged: string | null = null;

function WorkspaceTab(props: { workspace: Workspace; projectFolder: string; active: boolean; canRemove: boolean; index: number; count: number }) {
  const { workspace, projectFolder, active, canRemove, index, count } = props;
  const t = useMessages(shellMessages).tabs;
  const scene = useMessages(shellMessages).settings;
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The badge counts its workspace's working agents, on screen or not; closing it warns of every process.
  const working = useWorkspaceWorkingAgents(workspace.id);
  const running = useRunningCount([workspace.id]);
  // The folder it picked is shown after its name; the project's own is only in the hint.
  const own = ownFolder(workspace);
  // An output shown large: its title is its agent's, and closing it deletes nothing, the output stays on its canvas.
  const output = isOutput(workspace);
  const folder = own ?? projectFolder;
  const chooseFolder = async () => {
    const picked = await pickFolder(folder);
    if (picked) await launchFolderStore.getState().choose(picked, workspace.id);
  };
  // "Rename the workspace" of the palette.
  useUiRequest("renameWorkspace", (request) => {
    if (request.id !== workspace.id) return false;
    setEditing(true);
    return true;
  });

  if (editing) {
    return (
      <Input
        autoFocus
        aria-label={t.nameField}
        defaultValue={workspace.name}
        className="h-7 w-40 rounded-full"
        onBlur={(e) => {
          void workspacesStore.getState().rename(workspace.id, e.currentTarget.value).catch(fail("renameFailed"));
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }

  return (
    <div
      data-tab={workspace.id}
      data-active={active}
      draggable
      onDragStart={(e) => {
        dragged = workspace.id;
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (dragged && dragged !== workspace.id) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (dragged && dragged !== workspace.id) void workspacesStore.getState().move(dragged, index);
        dragged = null;
      }}
      onDragEnd={() => (dragged = null)}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className={cn(
        "group relative flex h-7.5 shrink-0 items-center rounded-full border pl-3 pr-1 text-(length:--text-ui) transition-[color,background-color,border-color] duration-(--dp-dur-fast) ease-(--dp-ease-out)",
        active ? "border-dp-line bg-dp-pill-on text-dp-text" : "border-transparent text-dp-text-2 hover:bg-dp-hover hover:text-dp-text",
      )}
    >
      {/*
        The whole tab selects, padding and badge included, as a pill of the floating bar. A
        document tab, not a Tabs trigger: it closes, drags and moves on Alt+arrows,
        which Radix's own arrow keys would fight. The tab draws its states itself, and
        tells the active one to assistive tech as the row's current page.
      */}
      <HintedButton
        // The workspace on screen is the current page of the row (a navigation, not a tablist: see above).
        aria-current={active ? "page" : undefined}
        aria-label={t.tabName(workspace.name, own ? folderName(own) : null, working)}
        hint={
          <span className="flex flex-col">
            <span>{workspace.name}</span>
            {folder && <span className="break-all font-mono text-background/85">{folder}</span>}
            {/* The count's own hint, in the tab's: a native title on the badge would stack on it. */}
            {working > 0 && <span className="text-background/85">{t.workingAgents(working)}</span>}
          </span>
        }
        variant="ghost"
        // No press scale: a tab selects at once, inside a frame that does not move.
        className="h-auto gap-0 self-stretch rounded-full px-0 text-(length:--text-ui) font-normal text-inherit hover:bg-transparent hover:text-inherit active:scale-100"
        onClick={() => workspacesStore.getState().select(workspace.id)}
        onDoubleClick={output ? undefined : () => setEditing(true)}
        // Alt+←/→: the keyboard's way to reorder (the drag's alternative).
        onKeyDown={(e) => {
          if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          e.preventDefault();
          void workspacesStore.getState().move(workspace.id, index + (e.key === "ArrowLeft" ? -1 : 1));
        }}
      >
        {isCode(workspace) && <Code2 data-code-icon aria-hidden className="mr-2 size-4 shrink-0 text-dp-text-2" />}
        {isNotes(workspace) && <BookOpen data-notes-icon aria-hidden className="mr-2 size-4 shrink-0 text-dp-text-2" />}
        {isSettings(workspace) && <Settings data-settings-icon aria-hidden className="mr-2 size-4 shrink-0 text-dp-text-2" />}
        {output && <LayoutPanelTop data-output-icon aria-hidden className="mr-2 size-4 shrink-0 text-dp-text-2" />}
        <span className="max-w-40 truncate">{workspace.name}</span>
        {own && (
          <span data-tab-folder className="ml-2 flex max-w-24 items-center gap-1 text-xs text-dp-text-3">
            <Folder aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{folderName(own)}</span>
          </span>
        )}
        {/* A canvas's count only: the code, notes and settings tabs hold no agent, and their "0" said nothing. */}
        {isCanvas(workspace) && (active || working > 0) && (
          // A count is quiet text, not a pill: mono, tabular, a step under the name.
          <span
            data-badge
            className={cn("ml-2 font-mono text-xs tabular-nums", active ? "text-dp-text-2" : "text-dp-text-3")}
          >
            {working}
          </span>
        )}
      </HintedButton>
      {canRemove && (
        <IconButton
          label={output ? t.closeOutput : t.deleteWorkspace}
          onClick={() => void removeWorkspace(workspace, running).catch(fail("deleteFailed"))}
          className="ml-1 size-6 rounded-full opacity-0 transition-[color,background-color,opacity,scale] group-hover:opacity-100 focus-visible:opacity-100 focus-visible:transition-none [&_svg:not([class*='size-'])]:size-3.5"
        >
          <X />
        </IconButton>
      )}
      {/* The context menu (right click) anchors on the tab itself. */}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute inset-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {!output && <DropdownMenuItem onSelect={() => setEditing(true)}>{t.rename}</DropdownMenuItem>}
          {/* The code, notes and settings workspaces stay on the project: no folder of their own. */}
          {isCanvas(workspace) && (
            <>
              <DropdownMenuSeparator />
              {/* The folder in force is the row's own second word: no sentence in a menu to explain it. */}
              <DropdownMenuItem onSelect={() => void chooseFolder().catch(fail("folderFailed"))}>
                <span className="min-w-0 flex-1 truncate">{t.folder}</span>
                <span data-folder-value title={folder} className="max-w-32 shrink truncate text-xs text-dp-text-3">
                  {folderName(folder)}
                </span>
              </DropdownMenuItem>
              {/* Only once a folder was picked: with none, the project's is already the one. */}
              {own !== null && (
                <DropdownMenuItem onSelect={() => void launchFolderStore.getState().useProjectFolder(workspace.id).catch(fail("folderFailed"))}>
                  {t.useProjectFolder}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {/* This canvas's files, beside what they act on: a tab not on screen is shown first, then its scene is used. */}
              <DropdownMenuItem data-scene-action="export" onSelect={() => exportCurrentScene(workspace.id)}>
                {scene.exportScene}
              </DropdownMenuItem>
              <DropdownMenuItem data-scene-action="import" onSelect={() => importIntoScene(workspace.id)}>
                {scene.importScene}
              </DropdownMenuItem>
              <DropdownMenuItem data-scene-action="png" onSelect={() => exportCurrentPng(workspace.id)}>
                {scene.exportPng}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <GreyedItem why={index === 0 ? t.alreadyFirst : null} onSelect={() => void workspacesStore.getState().move(workspace.id, index - 1)}>
            {t.moveLeft}
          </GreyedItem>
          <GreyedItem why={index === count - 1 ? t.alreadyLast : null} onSelect={() => void workspacesStore.getState().move(workspace.id, index + 1)}>
            {t.moveRight}
          </GreyedItem>
          <GreyedItem
            why={canRemove ? null : t.onlyCanvas}
            variant={output ? "default" : "destructive"}
            onSelect={() => void removeWorkspace(workspace, running).catch(fail("deleteFailed"))}
          >
            {output ? t.closeOutput : t.delete}
          </GreyedItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** How far the row fades at an edge it is cut at: tabs go on past it. */
const FADE_PX = 24;

/** The row's fade at the edges where tabs are cut off: with no scrollbar, the only sign that more are there. */
function edgeMask(start: boolean, end: boolean): string | undefined {
  if (!start && !end) return undefined;
  return `linear-gradient(to right, ${start ? "transparent" : "black"}, black ${FADE_PX}px, black calc(100% - ${FADE_PX}px), ${end ? "transparent" : "black"})`;
}

/**
 * Workspace tabs of the open project, then "+": a floating rounded bar under the title bar (`BARS_GAP` below it, at its
 * left inset), only as wide as its tabs and never past the right inset; its tabs are pills, the one on screen filled.
 * The tabs scroll sideways, by the wheel, without a scrollbar: their row must not drag itself, or a press on it would
 * move the window instead of scrolling. "+" stays outside it, always in reach; the tab on screen is scrolled into view,
 * and a cut edge fades. The bar's own padding moves the window, as the title bar's strip does.
 */
export function WorkspaceTabs() {
  const t = useMessages(shellMessages).tabs;
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const projectFolder = useProjects((s) => s.projects.find((p) => p.id === s.activeId)?.path ?? "");
  const scroller = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState({ start: false, end: false });
  const measure = useCallback(() => {
    const row = scroller.current;
    if (!row) return;
    const start = row.scrollLeft > 0;
    const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
    setCut((now) => (now.start === start && now.end === end ? now : { start, end }));
  }, []);
  // A new workspace, or one picked from the palette, is shown: never a current tab out of sight.
  useLayoutEffect(() => {
    const tab = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-tab]") ?? [])].find((el) => el.dataset.tab === activeId);
    tab?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
    // The row clips vertically: it must never scroll up to show a tab.
    if (scroller.current) scroller.current.scrollTop = 0;
    measure();
  }, [activeId, workspaces.length, measure]);
  useEffect(() => {
    const row = scroller.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [measure]);
  const mask = edgeMask(cut.start, cut.end);
  return (
    <nav
      aria-label={t.row}
      data-tauri-drag-region=""
      data-tabs-bar
      className="dp-glass-strong pointer-events-auto flex w-fit items-center gap-0.5 rounded-full px-1"
      style={{ height: TABS_HEIGHT, marginLeft: FLOAT_INSET, maxWidth: `calc(100% - ${2 * FLOAT_INSET}px)` }}
    >
      <div
        ref={scroller}
        data-tab-scroller
        onWheel={(e) => {
          if (e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY;
        }}
        onScroll={measure}
        className="flex h-full min-w-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      >
        {workspaces.map((workspace, index) => (
          <WorkspaceTab
            key={workspace.id}
            index={index}
            count={workspaces.length}
            workspace={workspace}
            projectFolder={projectFolder}
            active={workspace.id === activeId}
            canRemove={removable(workspaces, workspace)}
          />
        ))}
      </div>
      <IconButton
        label={t.newWorkspace}
        className="size-7 shrink-0 rounded-full"
        onClick={() => void workspacesStore.getState().create().catch(fail("createFailed"))}
      >
        <Plus />
      </IconButton>
    </nav>
  );
}
