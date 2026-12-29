import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { BookOpen, ChartColumn, Check, ChevronDown, Code2, Folder, LayoutPanelTop, Library, Plus, Settings, Shapes, X } from "lucide-react";
import { toastError } from "@/lib/errorToast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ICONS } from "@/commands/icons";
import { requestUi, useUiRequest } from "@/commands/uiRequests";
import { useWorkspaceWorkingAgents } from "@/agents/agentCounts";
import { folderName, launchFolderStore, pickFolder } from "@/agents/launchFolder";
import { messages, useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { useProjects } from "@/store/projects";
import { ownFolder } from "@/store/workspaceFolder";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { openUsage } from "@/usagePage/usagePageStore";
import { canRemove as removable, isCanvas, isCode, isLibrary, isNotes, isOutput, isSessionTab, isSettings, isUsage, useWorkspaces, workspacesStore, type Workspace } from "@/store/workspaces";
import { GreyedItem } from "@/menus/GreyedItem";
import { HintedButton, IconButton } from "./buttons";
import { barMenuOffset } from "./layout";
import { shellMessages } from "./messages";
import { exportCurrentPng, exportCurrentScene, importIntoScene } from "./sceneActions";
import { closedLine } from "./closedLine";
import { closeTab, deleteCanvas, reopenCanvas, reopenFailed } from "./workspaceActions";

type Failure = "renameFailed" | "deleteFailed" | "closeFailed" | "createFailed" | "folderFailed";

const fail = (what: Failure) => (error: unknown) => {
  const t = messages(shellMessages);
  toastError(t.tabs[what], { error });
};

const ICON = "size-4 shrink-0 text-dp-text-2";

/** The mark of a tab that is not a canvas, or of an output's. */
function KindIcon({ workspace, className }: { workspace: Workspace; className?: string }) {
  if (isCode(workspace)) return <Code2 data-code-icon aria-hidden className={cn(ICON, className)} />;
  if (isNotes(workspace)) return <BookOpen data-notes-icon aria-hidden className={cn(ICON, className)} />;
  if (isSettings(workspace)) return <Settings data-settings-icon aria-hidden className={cn(ICON, className)} />;
  if (isLibrary(workspace)) return <Library data-library-icon aria-hidden className={cn(ICON, className)} />;
  if (isUsage(workspace)) return <ChartColumn data-usage-icon aria-hidden className={cn(ICON, className)} />;
  if (isOutput(workspace)) return <LayoutPanelTop data-output-icon aria-hidden className={cn(ICON, className)} />;
  return null;
}

/** A drag of a tab (it stays inside this row): which one, where it was, and the tab it is over. */
interface TabDrag {
  id: string;
  from: number;
  over: string | null;
}

interface WorkspaceTabProps {
  workspace: Workspace;
  projectFolder: string;
  active: boolean;
  canRemove: boolean;
  index: number;
  count: number;
  drag: TabDrag | null;
  setDrag: Dispatch<SetStateAction<TabDrag | null>>;
}

function WorkspaceTab(props: WorkspaceTabProps) {
  const { workspace, projectFolder, active, canRemove, index, count, drag, setDrag } = props;
  // The dragged tab dims; a line at the target's edge says where it lands: after it when it comes from the left.
  const dragging = drag?.id === workspace.id;
  const lands = drag && !dragging && drag.over === workspace.id ? (drag.from < index ? "after" : "before") : null;
  const t = useMessages(shellMessages).tabs;
  const scene = useMessages(shellMessages).settings;
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The badge counts its workspace's working agents, on screen or not.
  const working = useWorkspaceWorkingAgents(workspace.id);
  // The folder it picked is shown after its name; the project's own is only in the hint.
  const own = ownFolder(workspace);
  // A tab of the session alone is not renamed nor deleted: closing an output shown large leaves it on its canvas.
  const named = !isSessionTab(workspace);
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
        className="h-7 w-40 shrink-0 scroll-mx-6 rounded-full"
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
        setDrag({ id: workspace.id, from: index, over: null });
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (!drag) return;
        if (!dragging) e.preventDefault();
        const over = dragging ? null : workspace.id;
        if (drag.over !== over) setDrag({ ...drag, over });
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDrag((now) => (now?.over === workspace.id ? { ...now, over: null } : now));
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (drag && !dragging) void workspacesStore.getState().move(drag.id, index);
        setDrag(null);
      }}
      onDragEnd={() => setDrag(null)}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className={cn(
        // The margin keeps a tab scrolled into view clear of the row's fade (`FADE_PX`).
        "group relative flex h-7.5 shrink-0 scroll-mx-6 items-center rounded-full border px-3 text-(length:--text-ui) transition-[color,background-color,border-color,padding] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-[color,background-color,border-color]",
        // The × keeps no room at rest: the tab opens by its width under the pointer, or with the keyboard in it.
        canRemove && "hover:pr-1 has-[:focus-visible]:pr-1",
        active ? "border-dp-line bg-dp-pill-on text-dp-text" : "border-transparent text-dp-text-2 hover:bg-dp-hover hover:text-dp-text",
        // The dragged tab steps back: a quieter ink and a dashed edge, never a fade of its words.
        dragging && "border-dashed border-dp-line text-dp-text-3",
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
        onDoubleClick={named ? () => setEditing(true) : undefined}
        // Alt+←/→: the keyboard's way to reorder (the drag's alternative).
        onKeyDown={(e) => {
          if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          e.preventDefault();
          void workspacesStore.getState().move(workspace.id, index + (e.key === "ArrowLeft" ? -1 : 1));
        }}
      >
        <KindIcon workspace={workspace} className="mr-2" />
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
          label={isCanvas(workspace) ? t.closeCanvas : t.closeOutput}
          onClick={() => void closeTab(workspace).catch(fail("closeFailed"))}
          data-tab-close
          className="size-6 w-0 overflow-hidden rounded-full border-x-0 opacity-0 transition-[color,background-color,opacity,scale,width,margin] group-hover:ml-1 group-hover:w-6 group-hover:opacity-100 group-has-[:focus-visible]:ml-1 group-has-[:focus-visible]:w-6 group-has-[:focus-visible]:opacity-100 focus-visible:transition-none [&_svg:not([class*='size-'])]:size-3.5"
        >
          <X />
        </IconButton>
      )}
      {/* Over the gap between two tabs, so that nothing moves to make room for it. */}
      {lands && (
        <span
          aria-hidden
          data-tab-drop={lands}
          className={cn("pointer-events-none absolute inset-y-1 w-0.5 rounded-full bg-dp-accent", lands === "before" ? "-left-0.5" : "-right-0.5")}
        />
      )}
      {/* The context menu (right click) anchors on the tab itself. */}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute inset-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {named && (
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <ICONS.rename />
              {t.rename}
            </DropdownMenuItem>
          )}
          {/* The code, notes and settings workspaces stay on the project: no folder of their own. */}
          {isCanvas(workspace) && (
            <>
              <DropdownMenuSeparator />
              {/* The folder in force is the row's own second word: no sentence in a menu to explain it. */}
              <DropdownMenuItem onSelect={() => void chooseFolder().catch(fail("folderFailed"))}>
                <ICONS.inFolder />
                <span className="min-w-0 flex-1 truncate">{t.folder}</span>
                <span data-folder-value title={folder} className="max-w-32 shrink truncate text-xs text-dp-text-3">
                  {folderName(folder)}
                </span>
              </DropdownMenuItem>
              {/* Only once a folder was picked: with none, the project's is already the one. */}
              {own !== null && (
                <DropdownMenuItem onSelect={() => void launchFolderStore.getState().useProjectFolder(workspace.id).catch(fail("folderFailed"))}>
                  <ICONS.toDefault />
                  {t.useProjectFolder}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {/* This canvas's files, beside what they act on: a tab not on screen is shown first, then its scene is used. */}
              <DropdownMenuItem data-scene-action="export" onSelect={() => exportCurrentScene(workspace.id)}>
                <ICONS.exportFile />
                {scene.exportScene}
              </DropdownMenuItem>
              <DropdownMenuItem data-scene-action="import" onSelect={() => importIntoScene(workspace.id)}>
                <ICONS.importFile />
                {scene.importScene}
              </DropdownMenuItem>
              <DropdownMenuItem data-scene-action="png" onSelect={() => exportCurrentPng(workspace.id)}>
                <ICONS.exportImage />
                {scene.exportPng}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <GreyedItem why={index === 0 ? t.alreadyFirst : null} onSelect={() => void workspacesStore.getState().move(workspace.id, index - 1)}>
            <ICONS.moveLeft />
            {t.moveLeft}
          </GreyedItem>
          <GreyedItem why={index === count - 1 ? t.alreadyLast : null} onSelect={() => void workspacesStore.getState().move(workspace.id, index + 1)}>
            <ICONS.moveRight />
            {t.moveRight}
          </GreyedItem>
          {isCanvas(workspace) && <DropdownMenuSeparator />}
          <GreyedItem why={canRemove ? null : t.onlyCanvas} onSelect={() => void closeTab(workspace).catch(fail("closeFailed"))}>
            <ICONS.close />
            {isCanvas(workspace) ? t.close : t.closeOutput}
          </GreyedItem>
          {isCanvas(workspace) && (
            <>
              <DropdownMenuSeparator />
              <GreyedItem why={canRemove ? null : t.onlyCanvas} variant="destructive" onSelect={() => void deleteCanvas(workspace).catch(fail("deleteFailed"))}>
                <ICONS.delete />
                {t.delete}
              </GreyedItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** What an open × adds to its tab: `w-6` and `ml-1`, less the padding it takes back (`px-3` to `pr-1`). */
const CLOSE_PX = 20;

/** How far the row fades at an edge it is cut at: tabs go on past it. */
const FADE_PX = 24;

/** The row's fade at the edges where tabs are cut off: with no scrollbar, the only sign that more are there. */
function edgeMask(start: boolean, end: boolean): string | undefined {
  if (!start && !end) return undefined;
  return `linear-gradient(to right, ${start ? "transparent" : "black"}, black ${FADE_PX}px, black calc(100% - ${FADE_PX}px), ${end ? "transparent" : "black"})`;
}

/** A row of the menu of every tab: its mark (a tick on the one on screen), its name, its agents at work. */
function TabMenuRow({ workspace, active, onPick }: { workspace: Workspace; active: boolean; onPick: () => void }) {
  const t = useMessages(shellMessages).tabs;
  const working = useWorkspaceWorkingAgents(workspace.id);
  const own = ownFolder(workspace);
  return (
    <DropdownMenuItem
      data-tab-row={workspace.id}
      aria-current={active ? "page" : undefined}
      aria-label={t.tabName(workspace.name, own ? folderName(own) : null, working)}
      onSelect={onPick}
    >
      {active ? <Check aria-hidden className="text-dp-accent-ink" /> : isCanvas(workspace) ? <Shapes aria-hidden className={ICON} /> : <KindIcon workspace={workspace} />}
      <span className={cn("min-w-0 flex-1 truncate", active && "font-medium")}>{workspace.name}</span>
      {working > 0 && <span className="shrink-0 text-xs text-dp-text-2">{t.workingAgents(working)}</span>}
    </DropdownMenuItem>
  );
}

/** What the row cannot show: which edges it is cut at, how many tabs are not wholly in view, whether the menu is there. */
interface Cut {
  start: boolean;
  end: boolean;
  hidden: number;
  menu: boolean;
}

/**
 * Workspace tabs of the open project, then "+", in the title bar: pills, the one on screen filled.
 * The tabs scroll sideways, by the wheel, without a scrollbar: their row must not drag itself, or a press on it would
 * move the window instead of scrolling. "+" stays outside it, always in reach; the tab on screen is scrolled into view,
 * also when the bar narrows, and a cut edge fades. While tabs are out of sight, a menu before "+" says how many and
 * lists every one.
 */
export function WorkspaceTabs() {
  const t = useMessages(shellMessages).tabs;
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const projectFolder = useProjects((s) => s.projects.find((p) => p.id === s.activeId)?.path ?? "");
  const scroller = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [drag, setDrag] = useState<TabDrag | null>(null);
  const [cut, setCut] = useState<Cut>({ start: false, end: false, hidden: 0, menu: false });
  const measure = useCallback(() => {
    const row = scroller.current;
    if (!row) return;
    const start = row.scrollLeft > 0;
    const right = row.scrollLeft + row.clientWidth;
    const end = right < row.scrollWidth - 1;
    // Whether the tabs would fit without the menu, whose own room is counted back: else it would hold itself open.
    // Counted without an open ×: a tab under the pointer must not bring the menu in, or take it away.
    const opened = [...row.querySelectorAll<HTMLElement>("[data-tab-close]")].reduce((sum, x) => sum + (x.offsetWidth * CLOSE_PX) / 24, 0);
    const menu = row.scrollWidth - opened > row.clientWidth + (menuButton.current?.offsetWidth ?? 0) + 1;
    const hidden = [...row.querySelectorAll<HTMLElement>("[data-tab]")].filter((tab) => tab.offsetLeft < row.scrollLeft - 1 || tab.offsetLeft + tab.offsetWidth > right + 1).length;
    setCut((now) => (now.start === start && now.end === end && now.hidden === hidden && now.menu === menu ? now : { start, end, hidden, menu }));
  }, []);
  const reveal = useCallback((id: string | null) => {
    const tab = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-tab]") ?? [])].find((el) => el.dataset.tab === id);
    tab?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
    // The row clips vertically: it must never scroll up to show a tab.
    if (scroller.current) scroller.current.scrollTop = 0;
  }, []);
  // A new workspace, or one picked from the palette, is shown: never a current tab out of sight.
  useLayoutEffect(() => {
    reveal(activeId);
    measure();
  }, [activeId, workspaces.length, measure, reveal]);
  useEffect(() => {
    const row = scroller.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    let width = row.clientWidth;
    const observer = new ResizeObserver(() => {
      // The bar narrowed or widened: the tab on screen stays in it. A tab that grew by a figure leaves the row where it is.
      // A tab opening for its ×, under the pointer or the keyboard: the row does not slide to the current one then.
      const open = row.querySelector<HTMLElement>("[data-tab]:hover, [data-tab]:has(:focus-visible)");
      if (open) {
        // Its × stays in reach. Cut by more than the × adds, it was cut already: a hover does not scroll to it.
        const over = open.offsetLeft + open.offsetWidth - (row.scrollLeft + row.clientWidth);
        if (over > 0 && over <= CLOSE_PX + 1) row.scrollLeft += over;
      } else if (row.clientWidth !== width) reveal(activeId);
      width = row.clientWidth;
      measure();
    });
    observer.observe(row);
    for (const tab of row.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [activeId, workspaces, measure, reveal]);
  const mask = edgeMask(cut.start, cut.end);
  return (
    <nav
      aria-label={t.row}
      className="flex h-full min-w-0 items-center"
    >
      <div
        ref={scroller}
        data-tab-scroller
        onWheel={(e) => {
          if (e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY;
        }}
        onScroll={measure}
        // Positioned: the tabs' offsets, which `measure` reads, are from the row.
        className="relative flex h-full min-w-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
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
            drag={drag}
            setDrag={setDrag}
          />
        ))}
      </div>
      {cut.menu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <HintedButton
              ref={menuButton}
              hint={t.allTabs(cut.hidden)}
              aria-label={t.allTabs(cut.hidden)}
              data-tabs-menu
              variant="ghost"
              // One width whatever its figure: the row beside it must not move as it scrolls.
              className="h-7 w-12 shrink-0 gap-1 rounded-full px-0 font-mono text-xs font-normal tabular-nums text-dp-text-2 hover:text-dp-text"
            >
              <ChevronDown />
              {cut.hidden}
            </HintedButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={barMenuOffset(28)} className="w-64">
            {workspaces.map((workspace) => (
              <TabMenuRow
                key={workspace.id}
                workspace={workspace}
                active={workspace.id === activeId}
                onPick={() => {
                  workspacesStore.getState().select(workspace.id);
                  // The one on screen, scrolled out of sight: picking it brings its tab back.
                  if (workspace.id === activeId) reveal(workspace.id);
                }}
              />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <NewTabMenu projectFolder={projectFolder} workspaces={workspaces} />
    </nav>
  );
}

/** How many closed canvases the + menu shows. */
const CLOSED_SHOWN = 3;

/** Opens a canvas in `path`: picked first, so that a cancelled pick makes no tab. */
async function newCanvasIn(projectFolder: string) {
  const picked = await pickFolder(projectFolder);
  if (!picked) return;
  const store = workspacesStore.getState();
  await store.create();
  const id = workspacesStore.getState().activeId;
  if (id) await launchFolderStore.getState().choose(picked, id);
}

/**
 * "+": every kind a tab can hold. A canvas is new each time; the project's code, memory, library, usage and settings tabs are one each,
 * so their rows go to the one open, and say so. The canvases closed last are under them, to open again.
 */
function NewTabMenu({ projectFolder, workspaces }: { projectFolder: string; workspaces: readonly Workspace[] }) {
  const t = useMessages(shellMessages).tabs;
  const closed = useWorkspaces((s) => s.closed);
  const store = () => workspacesStore.getState();
  const singles = [
    { kind: "code", icon: Code2, label: t.newCode, open: () => store().openCode(), here: workspaces.some(isCode) },
    { kind: "notes", icon: BookOpen, label: t.newMemory, open: () => store().openNotes(), here: workspaces.some(isNotes) },
    { kind: "library", icon: Library, label: t.newLibrary, open: async () => openLibrary(), here: workspaces.some(isLibrary) },
    { kind: "usage", icon: ChartColumn, label: t.newUsage, open: async () => openUsage(), here: workspaces.some(isUsage) },
    { kind: "settings", icon: Settings, label: t.newSettings, open: () => store().openSettings(), here: workspaces.some(isSettings) },
  ] as const;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={t.newTab} data-new-tab="" className="size-7 shrink-0 rounded-full">
          <Plus />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={barMenuOffset(28)} className={closed.length > 0 ? "w-76" : "w-60"}>
        <DropdownMenuItem data-new-tab-kind="canvas" onSelect={() => void store().create().catch(fail("createFailed"))}>
          <Shapes aria-hidden className={ICON} />
          {t.newCanvas}
        </DropdownMenuItem>
        <DropdownMenuItem data-new-tab-kind="canvas-folder" onSelect={() => void newCanvasIn(projectFolder).catch(fail("createFailed"))}>
          <Folder aria-hidden className={ICON} />
          {t.newCanvasIn}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {singles.map(({ kind, icon: Icon, label, open, here }) => (
          <DropdownMenuItem key={kind} data-new-tab-kind={kind} onSelect={() => void open().catch(fail("createFailed"))}>
            <Icon aria-hidden className={ICON} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {here && <span className="text-xs text-dp-text-3">{t.alreadyOpen}</span>}
          </DropdownMenuItem>
        ))}
        {closed.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t.closedCanvases}</DropdownMenuLabel>
            {closed.slice(0, CLOSED_SHOWN).map((canvas) => (
              <DropdownMenuItem key={canvas.id} data-closed-row={canvas.id} onSelect={() => void reopenCanvas(canvas.id).catch(reopenFailed)}>
                <Shapes aria-hidden className={ICON} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{canvas.name}</span>
                  <span className="truncate text-xs text-dp-text-2">{closedLine(canvas)}</span>
                </span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem data-closed-all="" onSelect={() => requestUi({ kind: "closedCanvases" })}>
              <span aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t.allClosed}</span>
              <span className="font-mono text-xs tabular-nums text-dp-text-2">{closed.length}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
