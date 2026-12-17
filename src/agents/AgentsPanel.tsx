import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  ChevronDown,
  Code2,
  Ellipsis,
  Folder,
  LayoutPanelTop,
  Network,
  Pause,
  Play,
  Plus,
  Search,
  Settings,
  Shapes,
  SquareTerminal,
  X,
} from "lucide-react";
import { useStore } from "zustand";
import { useCanvas } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { loadScene } from "@/canvas/sceneCache";
import { requestUi } from "@/commands/uiRequests";
import { Figures } from "@/components/Figures";
import { RoleMark } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { messages, useMessages } from "@/i18n";
import { listWorkspaces } from "@/ipc/db";
import { toastError } from "@/lib/errorToast";
import { formatDuration } from "@/lib/format";
import { returnFocus, useOpener } from "@/lib/focusReturn";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { FleetStatusPill } from "@/nodes/fleet/FleetStatusPill";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { STATUS_TEXT } from "@/nodes/terminal/StatusPill";
import { goToPlane } from "@/notifications/go";
import { notificationsMessages } from "@/notifications/messages";
import { Hint, IconButton } from "@/shell/buttons";
import { GreyedHint } from "@/shell/GreyedHint";
import { FLOAT_INSET, LANE_BOTTOM, LANE_RIGHT, LANE_TOP } from "@/shell/layout";
import { useLaneOccupant } from "@/shell/lane";
import { useActivities, useActivity } from "@/store/agentActivity";
import { nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { projectsStore, useProjects } from "@/store/projects";
import { terminalStatusStore, useTerminalStatus } from "@/store/terminalStatus";
import { rememberWorkspaceProjects, workspaceProjectsStore } from "@/store/workspaceProjects";
import { isCanvas, isOutput, useWorkspaces, workspacesStore, type Workspace } from "@/store/workspaces";
import { AgentMenu } from "./AgentMenu";
import { AgentRow, useRowPill } from "./AgentRow";
import { setAgentsFilter, setAgentsPanel, setAgentsView, useAgentsPanel, type AgentsPanelView } from "./agentsPanelState";
import { canPause, canResume, pauseAll, resumeAll, workspaceTerminalIds } from "./broadcast";
import { AGENTS, INDIGO } from "./catalog";
import { PANEL_FILTERS, type PanelFilter } from "./agentsView";
import { GroupMenu } from "./GroupMenu";
import { countsText } from "./groupSummary";
import { agentsMessages } from "./messages";
import { OutsideNamesMenu } from "./NamesMenu";
import { NewFleetButton } from "./NewFleetButton";
import { newConsole } from "./quickActions";
import { resumeOfferRoom, resumeOfferStore } from "./ResumeAllToast";
import { sessionsTree, workspaceLines, type ProjectBranch, type SessionRow, type SessionsTree, type WorkspaceLine } from "./sessionsView";
import { lookUpProjects } from "./waitingElsewhere";

const OUTSIDE = "outside";
/** The switch's segment: the one on raised in the track, as the sessions list shows it, never an accent outline. */
const SWITCH_SEGMENT = "data-active:border-dp-line data-active:bg-dp-surface data-active:shadow-sm";
const canvasKey = (id: string) => `canvas:${id}`;
const FLEETS = "fleets";
const projectKey = (id: string) => `project:${id}`;

/** A header row of the tree (a project, a group, the Fleets): a disclosure, so no press scale, its label in sentence case. */
const SECTION_ROW =
  "h-8 justify-start gap-2 rounded-md px-2 text-left text-xs font-normal active:scale-100 aria-expanded:bg-transparent aria-expanded:hover:bg-dp-hover";
// `-rotate-90` sets the `rotate` property: a list naming `transform` would never ease it.
const CHEVRON = "size-3.5 shrink-0 text-dp-text-2 transition-[rotate] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none";
/** A header row's surface: the row takes the hover, its button the click and the focus ring. */
const HEADER_ROW =
  "flex h-8 items-center rounded-md pr-1 transition-[background-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover motion-reduce:transition-none";
/** One level of the tree: a child starts under its parent's icon (the chevron's width and its gap). */
const LEVEL = "pl-5.5";
/**
 * A section header's figures, flush with the rows' ends: its menu (a group's, No group's names) stands over them, and
 * they give way while the pointer is on the header, its menu has the keyboard or is open.
 */
const HEADER_FIGURES =
  "ml-auto shrink-0 text-xs text-dp-text-2 transition-[opacity] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none group-hover/section:opacity-0 group-has-[[aria-haspopup]:focus-visible]/section:opacity-0 group-has-[[aria-haspopup][data-state=open]]/section:opacity-0";
/** A section header's menu, over its figures at the row's end. */
const HEADER_MENU = "absolute top-1 right-1 flex";
/** A row of the tree that goes somewhere: one line, the row's own hover. */
const GO_ROW = "h-8 w-full justify-start gap-2 rounded-md px-2 text-left text-(length:--text-ui) font-normal active:scale-100";

/** The canvas whose scene is on screen: the active tab, an output's canvas, else the last canvas shown (a Code or Notes tab keeps it). */
function sceneWorkspaceOf(workspaces: readonly Workspace[], activeId: string | null, lastCanvasId: string | null): string | null {
  const active = workspaces.find((w) => w.id === activeId);
  if (isCanvas(active)) return active.id;
  if (isOutput(active)) return active.output.canvasId;
  return lastCanvasId;
}

/** Other projects' tabs, read once a session for the rows that name them. */
const tabsRead = new Map<string, Promise<readonly Workspace[]>>();

/**
 * What the sidebar lists, read from the stores: the open project's canvases (the scene on screen, the others read by the
 * scene cache once a session, as "Go to" reads them), every other project's agents still in memory, their tabs' names.
 */
function useSessions(filter: PanelFilter, query: string): SessionsTree {
  const projects = useProjects((s) => s.projects);
  const openProjectId = useProjects((s) => s.activeId);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const lastCanvasId = useWorkspaces((s) => s.lastCanvasId);
  const sceneNodeIds = useCanvas((s) => s.nodeIds);
  const frames = useCanvas((s) => s.frames);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const projectOf = useStore(workspaceProjectsStore, (s) => s.projectOf);
  const [workspaceNames, setWorkspaceNames] = useState<Readonly<Record<string, string>>>({});
  const sceneWorkspaceId = sceneWorkspaceOf(workspaces, activeId, lastCanvasId);

  // The open project's other canvases: their nodes come into memory with their scene, as the palette's "Go to" reads them.
  useEffect(() => {
    for (const workspace of workspaces) {
      if (!isCanvas(workspace) || workspace.id === sceneWorkspaceId) continue;
      loadScene(workspace.id).catch((error: unknown) => console.warn(`sessions sidebar: ${workspace.name} not read`, error));
    }
  }, [workspaces, sceneWorkspaceId]);

  const tree = useMemo(
    () =>
      sessionsTree({
        projects,
        openProjectId,
        workspaces,
        sceneWorkspaceId,
        sceneNodeIds,
        frames,
        nodes,
        isClosed: (id) => nodesStore.getState().isClosed(id),
        statuses,
        activities,
        projectOf,
        workspaceNames,
        filter,
        query,
      }),
    [projects, openProjectId, workspaces, sceneWorkspaceId, sceneNodeIds, frames, nodes, statuses, activities, projectOf, workspaceNames, filter, query],
  );

  // A running agent whose canvas was read before the project map knew it: Rust says which project (the waiting chip's way).
  const unplaced = tree.unplaced.map((a) => a.id).join(",");
  useEffect(() => {
    if (unplaced) lookUpProjects(tree.unplaced);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids say when to ask again
  }, [unplaced]);

  // Another project's rows name their canvas: its tabs are read once.
  const unnamed = [...new Set(tree.branches.filter((b) => !b.open && b.others.some((r) => r.workspaceName === null)).map((b) => b.id))].join(",");
  useEffect(() => {
    if (!unnamed) return;
    let alive = true;
    for (const projectId of unnamed.split(",")) {
      let read = tabsRead.get(projectId);
      if (!read) {
        read = listWorkspaces(projectId) as Promise<readonly Workspace[]>;
        tabsRead.set(projectId, read);
        read.catch(() => tabsRead.delete(projectId));
      }
      read.then(
        (tabs) => {
          rememberWorkspaceProjects(tabs.map((w) => [w.id, w.projectId] as const));
          if (alive) setWorkspaceNames((names) => ({ ...names, ...Object.fromEntries(tabs.map((w) => [w.id, w.name])) }));
        },
        (error: unknown) => console.warn("sessions sidebar: tabs not read", error),
      );
    }
    return () => {
      alive = false;
    };
  }, [unnamed]);

  return tree;
}

/** Another project's ＋: that project opens, then its ＋ menu (the tool rail's, which answers the palette too). */
async function newAgentIn(projectId: string) {
  const project = projectsStore.getState().projects.find((p) => p.id === projectId);
  if (!project) return;
  try {
    await projectsStore.getState().open(projectId);
  } catch (error) {
    toastError(messages(notificationsMessages).openFailed(project.name), { error });
    return;
  }
  // Another project was asked for meanwhile: that one shows, not this menu.
  if (projectsStore.getState().activeId !== projectId) return;
  // The ＋ menu that answers is the tool rail's, on a canvas only: a project that comes back on its Code or Notes tab
  // shows its last canvas first.
  const { workspaces, activeId, lastCanvasId } = workspacesStore.getState();
  if (!isCanvas(workspaces.find((w) => w.id === activeId))) {
    const canvas = workspaces.find((w) => w.id === lastCanvasId && isCanvas(w)) ?? workspaces.find(isCanvas);
    if (canvas) workspacesStore.getState().select(canvas.id);
  }
  requestUi({ kind: "agentMenu", view: "agents" });
}

/**
 * The sessions sidebar: the user's agents across their projects, in the right lane (shell/layout.ts), on its edge and
 * its top, the lane's width: the lane's occupant, which a work window folds (panelFold.ts). Its switch shows the open
 * project's workspaces instead. The project on screen comes first, unfolded: its canvas on screen by group, its Fleets,
 * then its other canvases' agents; every other project folded, with the agents that run there (sessionsView.ts).
 */
export function AgentsPanel() {
  const t = useMessages(agentsMessages).panel;
  // On screen, it holds the lane: the work area, the work windows and the camera keep clear of it.
  useLaneOccupant("agents");
  const filter = useAgentsPanel((s) => s.filter);
  const view = useAgentsPanel((s) => s.view);
  // The room the Resume offer takes, a line more when it names the finished sub-agents it leaves stopped.
  const offerRoom = useStore(resumeOfferStore, resumeOfferRoom);
  // Its Close gives the keyboard back to what opened it (the rail's Agents button, or what had it before the palette), else to that button.
  const opener = useOpener();
  const panel = useRef<HTMLElement>(null);
  const closePanel = () => {
    returnFocus(opener, panel.current) || returnFocus(document.querySelector<HTMLElement>("[data-agents-toggle]"), panel.current);
    setAgentsPanel(false);
  };
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const searchToggle = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setQuery("");
    setSearching(false);
    searchToggle.current?.focus();
  };
  const tree = useSessions(filter, query);
  // The folds live as long as the sidebar: the Workspaces view and back keep them.
  const folds = useFolds();

  return (
    <aside
      ref={panel}
      aria-label={t.title}
      className="dp-glass-strong absolute z-30 flex w-84 flex-col overflow-hidden rounded-xl p-2"
      // A sidebar: the lane's height, its foot (New agent) on the lane's foot, or one gap above the Resume offer.
      style={{ right: LANE_RIGHT, top: LANE_TOP, height: `calc(100% - ${LANE_TOP + (offerRoom === null ? LANE_BOTTOM : offerRoom + FLOAT_INSET)}px)` }}
    >
      <Tabs value={view} onValueChange={(next) => setAgentsView(next as AgentsPanelView)} className="min-h-0 flex-1 gap-0">
        <div className="flex shrink-0 items-center gap-1">
          <TabsList aria-label={t.views} className="h-8 flex-1">
            <TabsTrigger value="agents" data-view="agents" className={SWITCH_SEGMENT}>
              {t.agentsView}
            </TabsTrigger>
            <TabsTrigger value="workspaces" data-view="workspaces" className={SWITCH_SEGMENT}>
              {t.workspacesView}
            </TabsTrigger>
          </TabsList>
          <IconButton label={t.closePanel} onClick={closePanel}>
            <X />
          </IconButton>
        </div>
        <SearchRow
          view={view}
          lead={view === "agents" ? <Figures text={t.active(tree.active)} /> : <OpenProjectName />}
          actions={view === "agents" ? <AgentsActions /> : null}
          searching={searching}
          query={query}
          setQuery={setQuery}
          openSearch={() => setSearching(true)}
          closeSearch={closeSearch}
          toggleRef={searchToggle}
        />
        <TabsContent value="agents" className="flex min-h-0 flex-1 flex-col">
          <AgentsTree tree={tree} filter={filter} query={query} folds={folds} />
        </TabsContent>
        <TabsContent value="workspaces" className="min-h-0 flex-1 overflow-y-auto">
          <WorkspacesList query={query} />
        </TabsContent>
      </Tabs>
      <footer className="mt-1 flex shrink-0 items-center gap-1 border-t border-dp-line pt-2">
        <AgentMenu
          side="left"
          trigger={() => (
            <Button type="button" variant="ghost" size="sm" data-new-agent className="gap-2 px-2 font-normal text-dp-text-2 hover:text-dp-text">
              <Plus />
              {t.newAgent}
            </Button>
          )}
        />
        <span className="ml-auto flex items-center gap-1">
          <IconButton label={t.newConsole} onClick={() => newConsole()}>
            <SquareTerminal />
          </IconButton>
          {/* A team is a Fleet's: the place "Compose a group" had. */}
          <NewFleetButton />
        </span>
      </footer>
    </aside>
  );
}

/** The open project's name, at the head of the Workspaces view. */
function OpenProjectName() {
  const name = useProjects((s) => s.projects.find((p) => p.id === s.activeId)?.name ?? "");
  return <span className="truncate">{name}</span>;
}

/** The line under the switch: what the view counts, its actions, the search (a field once asked for). */
function SearchRow(props: {
  view: AgentsPanelView;
  lead: ReactNode;
  actions: ReactNode;
  searching: boolean;
  query: string;
  setQuery: (query: string) => void;
  openSearch: () => void;
  closeSearch: () => void;
  toggleRef: React.Ref<HTMLButtonElement>;
}) {
  const { view, lead, actions, searching, query, setQuery, openSearch, closeSearch, toggleRef } = props;
  const t = useMessages(agentsMessages).panel;
  const placeholder = view === "agents" ? t.searchAgents : t.searchWorkspaces;
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-1 pt-1 pl-2">
        <span data-sidebar-lead className="min-w-0 truncate text-xs text-dp-text-2">
          {lead}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {actions}
          <IconButton ref={toggleRef} label={t.search} aria-expanded={searching} onClick={() => (searching ? closeSearch() : openSearch())}>
            <Search />
          </IconButton>
        </span>
      </div>
      {searching && (
        <div className="flex shrink-0 items-center gap-1 pt-1">
          <Input
            autoFocus
            // Text, not "search": the field's own clear button would stand beside the close.
            type="text"
            role="searchbox"
            value={query}
            aria-label={placeholder}
            placeholder={placeholder}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              // The field's Escape is its own: it closes the search, never the sidebar or a dialog under it.
              e.stopPropagation();
              closeSearch();
            }}
            className="h-7 bg-dp-field text-xs"
          />
          <IconButton label={t.closeSearch} onClick={closeSearch}>
            <X />
          </IconButton>
        </div>
      )}
    </>
  );
}

/** Pause all and Resume all (the canvas on screen's terminals, as they always were), and the tree's fold actions. */
function AgentsActions() {
  const t = useMessages(agentsMessages).panel;
  const nodeIds = useCanvas((s) => s.nodeIds);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  // What Pause all and Resume all would act on, read as the broadcast reads it: running agents at work, running agents at rest.
  const facts = nodeIds.flatMap((id) => {
    const payload = terminalOf(nodes[id]);
    if (!payload || payload.oneShot) return [];
    return [{ agent: payload.agent, running: statuses[id]?.state === "running", activity: activities[id]?.activity }];
  });
  const canPauseAny = facts.some(canPause);
  const canResumeAny = facts.some(canResume);
  return (
    <>
      {/* Greyed, with why, while there is nothing to act on: a click would only toast "Nothing to pause". */}
      <GreyedHint label={canPauseAny ? null : t.nothingToPause} side="bottom" className="cursor-not-allowed">
        <IconButton label={t.pauseAll} disabled={!canPauseAny} onClick={() => void pauseAll(workspaceTerminalIds())}>
          <Pause />
        </IconButton>
      </GreyedHint>
      <GreyedHint label={canResumeAny ? null : t.nothingToResume} side="bottom" className="cursor-not-allowed">
        <IconButton label={t.resumeAll} disabled={!canResumeAny} onClick={() => void resumeAll(workspaceTerminalIds())}>
          <Play />
        </IconButton>
      </GreyedHint>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={t.moreActions}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => foldStore.collapseAll()}>{t.foldAll}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => foldStore.expandAll()}>{t.unfoldAll}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/*
 * The tree's folds: a project is unfolded by default when it is the open one, folded otherwise; a group, the "No group"
 * section and the Fleets unfolded. The person's folds last while the sidebar is mounted. A store, not a component's
 * state: "Collapse all" in the actions' menu reaches the tree beside it.
 */
interface Folds {
  folded: ReadonlySet<string>;
  unfolded: ReadonlySet<string>;
}
let folds: Folds = { folded: new Set(), unfolded: new Set() };
const foldListeners = new Set<() => void>();
let knownKeys: { projects: string[]; sections: string[] } = { projects: [], sections: [] };
const setFolds = (next: Folds) => {
  folds = next;
  foldListeners.forEach((listen) => listen());
};
const foldStore = {
  collapseAll: () => setFolds({ folded: new Set([...knownKeys.projects, ...knownKeys.sections]), unfolded: new Set() }),
  expandAll: () => setFolds({ folded: new Set(), unfolded: new Set(knownKeys.projects) }),
  toggle: (key: string, open: boolean) => {
    const folded = new Set(folds.folded);
    const unfolded = new Set(folds.unfolded);
    if (open) {
      folded.add(key);
      unfolded.delete(key);
    } else {
      unfolded.add(key);
      folded.delete(key);
    }
    setFolds({ folded, unfolded });
  },
};

function useFolds(): Folds {
  const [, rerender] = useState(0);
  useEffect(() => {
    const listen = () => rerender((n) => n + 1);
    foldListeners.add(listen);
    return () => {
      foldListeners.delete(listen);
      // Each sidebar opens on the default folds.
      if (foldListeners.size === 0) folds = { folded: new Set(), unfolded: new Set() };
    };
  }, []);
  return folds;
}

function AgentsTree({ tree, filter, query, folds }: { tree: SessionsTree; filter: PanelFilter; query: string; folds: Folds }) {
  const t = useMessages(agentsMessages).panel;
  const { folded, unfolded } = folds;
  knownKeys = {
    projects: tree.branches.map((b) => projectKey(b.id)),
    sections: tree.branches.flatMap((b) => [
      ...b.sections.map((s) => s.id ?? OUTSIDE),
      ...(b.allFleets > 0 ? [FLEETS] : []),
      ...(b.open ? [...new Set(b.others.map((r) => canvasKey(r.workspaceId)))] : []),
    ]),
  };
  const searching = query.trim() !== "";
  // Searching, every project that lists a match is unfolded.
  const expanded = (branch: ProjectBranch) => {
    const key = projectKey(branch.id);
    if (searching && branch.shown > 0) return true;
    return unfolded.has(key) || (branch.open && !folded.has(key));
  };
  return (
    <>
      <ToggleGroup
        type="single"
        aria-label={t.filters}
        value={filter}
        // One filter is always on: pressing it again keeps it.
        onValueChange={(id) => id && setAgentsFilter(id as PanelFilter)}
        spacing={0.5}
        className="w-full shrink-0 flex-wrap py-2"
      >
        {/* Stopped is counted apart from Ready, and has its chip only while an agent is stopped (or its filter is on). */}
        {PANEL_FILTERS.filter(({ id }) => id !== "stopped" || tree.counts.stopped > 0 || filter === "stopped").map(({ id, label }) => (
          <ToggleGroupItem
            key={id}
            value={id}
            data-filter={id}
            data-on={id === filter}
            variant="choice"
            size="sm"
            className="gap-1 px-2 data-[state=on]:dp-on-soft"
          >
            {label}
            <span className="font-mono text-xs text-dp-text-3 tabular-nums">{tree.counts[id]}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {/* A native scroller: the panel has only a max-height, and a ScrollArea's viewport needs a definite one. */}
      <div data-sessions-tree className="min-h-0 flex-1 overflow-y-auto">
        {tree.branches.map((branch) => (
          <ProjectBranchView
            key={branch.id}
            branch={branch}
            open={expanded(branch)}
            folded={folded}
            empty={branch.open && branch.shown === 0 ? (searching ? t.noMatch : branch.total > 0 ? t.noneInFilter : t.none) : null}
          />
        ))}
      </div>
    </>
  );
}

function ProjectBranchView({ branch, open, folded, empty }: { branch: ProjectBranch; open: boolean; folded: ReadonlySet<string>; empty: string | null }) {
  const t = useMessages(agentsMessages).panel;
  const now = useNow(15_000);
  const key = projectKey(branch.id);
  return (
    <section data-project={branch.id} data-open-project={branch.open || undefined} className="not-first:mt-1">
      <div data-project-header className={cn(HEADER_ROW, "group/project")}>
        <Button
          type="button"
          variant="ghost"
          data-project-toggle={branch.id}
          aria-expanded={open}
          aria-label={t.projectAgents(branch.name, branch.shown)}
          onClick={() => foldStore.toggle(key, open)}
          className={cn(SECTION_ROW, "min-w-0 flex-1 text-(length:--text-ui) hover:bg-transparent aria-expanded:hover:bg-transparent")}
        >
          <ChevronDown className={cn(CHEVRON, !open && "-rotate-90")} />
          <Folder aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
          <span className={cn("truncate", branch.open ? "font-medium text-dp-text" : "text-dp-text-2")}>{branch.name}</span>
          <span className="ml-auto shrink-0 font-mono text-xs text-dp-text-3 tabular-nums">{branch.shown}</span>
        </Button>
        {branch.open ? (
          <AgentMenu
            side="left"
            trigger={() => (
              <IconButton label={t.launchAgent} className="size-6 text-dp-text-3">
                <Plus />
              </IconButton>
            )}
          />
        ) : (
          <IconButton label={t.newAgentIn(branch.name)} className="size-6 text-dp-text-3" onClick={() => void newAgentIn(branch.id)}>
            <Plus />
          </IconButton>
        )}
      </div>
      {open && (
        <div className={LEVEL}>
          {branch.sections.map((section) => {
            const sectionKey = section.id ?? OUTSIDE;
            const sectionOpen = !folded.has(sectionKey);
            return (
              <section key={sectionKey} className="not-first:mt-1">
                <div data-group-header className={cn(HEADER_ROW, "group/section relative pr-0")}>
                  <Button
                    type="button"
                    variant="ghost"
                    data-section={sectionKey}
                    aria-expanded={sectionOpen}
                    onClick={() => foldStore.toggle(sectionKey, sectionOpen)}
                    // The header row around it takes the hover.
                    className={cn(SECTION_ROW, "min-w-0 flex-1 pr-1 hover:bg-transparent aria-expanded:hover:bg-transparent")}
                  >
                    <ChevronDown className={cn(CHEVRON, !sectionOpen && "-rotate-90")} />
                    {/* The group's colour as the terminal header draws its role: a bar, the round dot is each agent's below. */}
                    <RoleMark color={section.color ?? "var(--dp-text-3)"} />
                    <span className="truncate font-medium text-dp-text">{section.name}</span>
                    <span className={HEADER_FIGURES}>
                      <Figures text={countsText(section)} />
                    </span>
                  </Button>
                  <span className={HEADER_MENU}>
                  {section.id === null && <OutsideNamesMenu />}
                  {section.id && (
                    <GroupMenu
                      groupId={section.id}
                      trigger={
                        <IconButton
                          label={t.groupMenu}
                          className="size-6 opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                        >
                          <Ellipsis />
                        </IconButton>
                      }
                    />
                  )}
                  </span>
                </div>
                {sectionOpen && (
                  <div className={LEVEL}>
                  {section.agents.map((a) => (
                    <AgentRow
                      key={a.id}
                      id={a.id}
                      showAgent={section.mixed}
                      onOpen={() => focusNode(a.id)}
                      trailing={
                        // A column of its own, so the times line up.
                        <span className="w-12 shrink-0 text-right text-xs whitespace-nowrap text-dp-text-2">
                          {a.since !== undefined ? <Figures text={formatDuration(now - a.since)} /> : ""}
                        </span>
                      }
                    />
                  ))}
                  </div>
                )}
              </section>
            );
          })}
          {branch.allFleets > 0 && branch.fleets.length > 0 && (
            <section className="not-first:mt-1">
              <Button
                type="button"
                variant="ghost"
                data-section={FLEETS}
                aria-expanded={!folded.has(FLEETS)}
                onClick={() => foldStore.toggle(FLEETS, !folded.has(FLEETS))}
                className={cn(SECTION_ROW, "w-full pr-1")}
              >
                <ChevronDown className={cn(CHEVRON, folded.has(FLEETS) && "-rotate-90")} />
                {/* A group's bar's room: the Fleets' label lines up with the groups'. */}
                <span aria-hidden className="w-2 shrink-0" />
                <span className="font-medium text-dp-text">{t.fleets}</span>
                <span className="ml-auto font-mono text-xs text-dp-text-2 tabular-nums">{branch.allFleets}</span>
              </Button>
              {!folded.has(FLEETS) && (
                <div className={LEVEL}>
                  {branch.fleets.map((fleet) => (
                    <FleetRow key={fleet.id} id={fleet.id} name={fleet.name} />
                  ))}
                </div>
              )}
            </section>
          )}
          {branch.open
            ? canvasesOf(branch.others).map(({ workspaceId, name, rows }) => {
                const sectionKey = canvasKey(workspaceId);
                const sectionOpen = !folded.has(sectionKey);
                return (
                  <section key={sectionKey} data-canvas-section={workspaceId} className="not-first:mt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      data-section={sectionKey}
                      aria-expanded={sectionOpen}
                      onClick={() => foldStore.toggle(sectionKey, sectionOpen)}
                      className={cn(SECTION_ROW, "w-full pr-1")}
                    >
                      <ChevronDown className={cn(CHEVRON, !sectionOpen && "-rotate-90")} />
                      {/* Another canvas of the project, not a group: its tab's mark where a group has its bar. */}
                      <Shapes aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
                      <span className="truncate font-medium text-dp-text">{name}</span>
                      <span className="ml-auto font-mono text-xs text-dp-text-2 tabular-nums">{rows.length}</span>
                    </Button>
                    {sectionOpen && (
                      <div className={LEVEL}>
                        {rows.map((row) => (
                          <ElsewhereRow key={row.id} row={row} projectId={branch.id} />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })
            : branch.others.map((row) => <ElsewhereRow key={row.id} row={row} projectId={branch.id} showWhere />)}
          {empty && <p className="py-4 text-center text-xs text-dp-text-2">{empty}</p>}
        </div>
      )}
    </section>
  );
}

/** The open project's other canvases, in the order their rows come (their tabs'), each with its rows. */
function canvasesOf(rows: readonly SessionRow[]): { workspaceId: string; name: string; rows: SessionRow[] }[] {
  const canvases: { workspaceId: string; name: string; rows: SessionRow[] }[] = [];
  for (const row of rows) {
    const canvas = canvases.find((c) => c.workspaceId === row.workspaceId);
    if (canvas) canvas.rows.push(row);
    else canvases.push({ workspaceId: row.workspaceId, name: row.workspaceName ?? "", rows: [row] });
  }
  return canvases;
}

/** A Fleet of the canvas on screen: its dot, its name and mark, the word its node's header shows (`FleetStatusPill`). */
function FleetRow({ id, name }: { id: string; name: string }) {
  const status = useTerminalStatus(id);
  const activity = useActivity(id);
  const pill = useRowPill(id);
  return (
    <Button type="button" variant="ghost" data-fleet-row={id} onClick={() => focusNode(id)} className={cn(GO_ROW, "pr-1")}>
      {pill && <StatusDot state={DOT_OF_TONE[pill.tone]} />}
      <span className="min-w-0 truncate text-dp-text">{name}</span>
      <Network aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
      <span className="ml-auto">
        <FleetStatusPill dot={false} nodeId={id} status={status} activity={activity} indigo={AGENTS.claude.tint === INDIGO} />
      </span>
    </Button>
  );
}

/**
 * An agent of another canvas or project: its dot, its name and mark, then the canvas it stands on (`showWhere`, another
 * project's rows) or its state's word (under its canvas's header). A click goes there, its project opened first if it
 * is not the one on screen: the waiting chip's way (`goToPlane`).
 */
function ElsewhereRow({ row, projectId, showWhere = false }: { row: SessionRow; projectId: string; showWhere?: boolean }) {
  const t = useMessages(agentsMessages).panel;
  const pill = useRowPill(row.id);
  const meta = AGENTS[row.agent];
  const where = row.workspaceName ?? "";
  return (
    <Hint label={where ? t.goTo(row.name, where) : row.name}>
      <Button
        type="button"
        variant="ghost"
        data-session-row={row.id}
        onClick={() => void goToPlane({ projectId, workspaceId: row.workspaceId, nodeId: row.id }, row.name).catch((error: unknown) => console.warn("agent not reached", error))}
        className={cn(GO_ROW, "pr-1")}
      >
        {pill && <StatusDot state={DOT_OF_TONE[pill.tone]} label={pill.label} />}
        <span className="min-w-0 truncate text-dp-text">{row.name}</span>
        {row.fleet ? <Network aria-hidden className="size-3.5 shrink-0 text-dp-text-2" /> : <meta.Icon aria-hidden className="size-3.5 shrink-0" />}
        {showWhere ? (
          <span data-workspace-name className="ml-auto max-w-32 shrink-0 truncate text-xs text-dp-text-3">
            {where}
          </span>
        ) : (
          <span className={cn(STATUS_TEXT, "ml-auto")}>{pill?.label}</span>
        )}
      </Button>
    </Hint>
  );
}

const KIND_ICONS: Record<WorkspaceLine["kind"], typeof Shapes> = {
  canvas: Shapes,
  code: Code2,
  notes: BookOpen,
  settings: Settings,
  output: LayoutPanelTop,
};

/** The open project's tabs, in their order, each with its agents as its badge counts them; a click shows it. */
function WorkspacesList({ query }: { query: string }) {
  const t = useMessages(agentsMessages);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const lines = workspaceLines(workspaces, nodes, (id) => nodesStore.getState().isClosed(id), statuses, activities, query);
  if (lines.length === 0) return <p className="py-4 text-center text-xs text-dp-text-2">{t.panel.noMatch}</p>;
  return (
    <ul className="pt-2">
      {lines.map((line) => {
        const Icon = KIND_ICONS[line.kind] ?? Shapes;
        const current = line.id === activeId;
        // A canvas says what it holds; the code, notes, settings and outputs' tabs hold no agent.
        const figures = line.holdsAgents
          ? [String(line.agents), line.waiting > 0 && t.summary.waiting(line.waiting), line.working > 0 && t.summary.working(line.working)].filter(Boolean).join(" · ")
          : "";
        return (
          <li key={line.id}>
            <Button
              type="button"
              variant="ghost"
              data-workspace-row={line.id}
              aria-current={current ? "page" : undefined}
              onClick={() => workspacesStore.getState().select(line.id)}
              className={cn(GO_ROW, current && "bg-dp-hover")}
            >
              <Icon aria-hidden className="size-4 shrink-0 text-dp-text-2" />
              <span className={cn("min-w-0 truncate", current ? "font-medium text-dp-text" : "text-dp-text")}>{line.name}</span>
              {current && <span className="sr-only">{t.panel.onScreen}</span>}
              <span className="ml-auto shrink-0 text-xs text-dp-text-2">
                <Figures text={figures} />
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
