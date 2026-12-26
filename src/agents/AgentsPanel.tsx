import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { useComposedRefs } from "radix-ui/internal";
import { ChevronDown, Ellipsis, Folder, Network, Pause, Play, Plus, Search, Shapes, SquareTerminal, X } from "lucide-react";
import { useStore } from "zustand";
import { useCanvas } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { Figures } from "@/components/Figures";
import { RoleMark } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { formatDuration } from "@/lib/format";
import { focusOpener, returnFocus, useOpener } from "@/lib/focusReturn";
import { PANEL_MOTION, unpointed } from "@/lib/panelMotion";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { FleetStatusPill } from "@/nodes/fleet/FleetStatusPill";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { STATUS_TEXT } from "@/nodes/terminal/StatusPill";
import { HeaderButton } from "@/nodes/terminal/TerminalHeader";
import { toastError } from "@/lib/errorToast";
import { goToPlane } from "@/notifications/go";
import { Hint, IconButton } from "@/shell/buttons";
import { GreyedHint } from "@/shell/GreyedHint";
import { FLOAT_INSET, LANE_BOTTOM, LANE_RIGHT, LANE_TOP } from "@/shell/layout";
import { useLaneOccupant } from "@/shell/lane";
import { useActivities, useActivity } from "@/store/agentActivity";
import { nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { useProjects } from "@/store/projects";
import { terminalStatusStore, useTerminalStatus } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { useWorkspaces } from "@/store/workspaces";
import { AgentMenu } from "./AgentMenu";
import { CloseFinishedButton } from "./CloseFinishedButton";
import { AgentRow, useRowPill } from "./AgentRow";
import { setAgentsFilter, setAgentsPanel, takeAgentsKeyboard, setAgentsView, useAgentsPanel, type AgentsPanelView } from "./agentsPanelState";
import { canPause, canResume, pauseAgents, pauseAll, pausedStore, resumeAgent, resumeAll, workspaceTerminalIds } from "./broadcast";
import { knownNode } from "./canvasAgents";
import { reachAgentOn, requestCloseOn } from "./closeAnywhere";
import { AGENTS, INDIGO } from "./catalog";
import { PANEL_FILTERS, type PanelFilter } from "./agentsView";
import { GroupMenu } from "./GroupMenu";
import { countsText } from "./groupSummary";
import { agentsMessages } from "./messages";
import { useSubagentsByNode, type SubagentRow } from "./subagentRows";
import { OutsideNamesMenu } from "./NamesMenu";
import { NewFleetButton } from "./NewFleetButton";
import { newConsole } from "./quickActions";
import { useSessions } from "./useSessions";
import { resumeOfferRoom, resumeOfferStore } from "./ResumeAllToast";
import { elsewhereProjects, type Elsewhere, type SessionRow, type SessionsTree } from "./sessionsView";
import { lookUpProjects } from "./waitingElsewhere";

const OUTSIDE = "outside";
const canvasKey = (id: string) => `canvas:${id}`;
const FLEETS = "fleets";
const projectKey = (id: string) => `project:${id}`;
/** The switch's segment: the one on raised in the track, never an accent outline. */
const SWITCH_SEGMENT = "data-active:border-dp-line data-active:bg-dp-surface data-active:shadow-sm";

/** A header row of the tree (a group, the Fleets, another canvas): a disclosure, so no press scale, its label in sentence case. */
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


/** The other projects' agents, read from the stores; the ones Rust has not placed yet are asked of it. */
function useElsewhere(filter: PanelFilter, query: string): Elsewhere {
  const projects = useProjects((s) => s.projects);
  const openProjectId = useProjects((s) => s.activeId);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const projectOf = useStore(workspaceProjectsStore, (s) => s.projectOf);
  const subagents = useSubagentsByNode();
  const elsewhere = useMemo(
    () => elsewhereProjects({ projects, openProjectId, workspaces, nodes, isClosed: (id) => nodesStore.getState().isClosed(id), statuses, activities, subagents, projectOf, filter, query }),
    [projects, openProjectId, workspaces, nodes, statuses, activities, subagents, projectOf, filter, query],
  );
  const unplaced = elsewhere.unplaced.map((a) => a.id).join(",");
  useEffect(() => {
    if (unplaced) lookUpProjects(elsewhere.unplaced);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids say when to ask again
  }, [unplaced]);
  return elsewhere;
}

/**
 * The Agents dropdown: the open project's agents, hanging in the right lane (shell/layout.ts), on its edge and its top,
 * the lane's width, as tall as what it lists and never past the lane's foot, where the list scrolls. It is the lane's
 * occupant, which a work window folds (panelFold.ts). The canvas on screen comes first, by group, then its Fleets, then
 * the project's other canvases; its second tab lists the other projects with an active agent, under the same filters
 * (sessionsView.ts).
 */
export function AgentsPanel({ ref }: { ref?: Ref<HTMLElement> }) {
  const t = useMessages(agentsMessages).panel;
  // On screen, it holds the lane: the work area, the work windows and the camera keep clear of it.
  useLaneOccupant("agents");
  const filter = useAgentsPanel((s) => s.filter);
  const view = useAgentsPanel((s) => s.view);
  // Closed, it is still drawn while its exit runs (ProjectView's `Presence`).
  const open = useAgentsPanel((s) => s.open);
  const [openedAtOnce] = useState(unpointed);
  // The room the Resume offer takes, a line more when it names the finished sub-agents it leaves stopped.
  const offerRoom = useStore(resumeOfferStore, resumeOfferRoom);
  // Its Close gives the keyboard back to what opened it (the title bar's count, or what had it before the palette), else to that button.
  const opener = useOpener();
  const panel = useRef<HTMLElement>(null);
  const panelRefs = useComposedRefs(panel, ref);
  const closePanel = () => {
    returnFocus(from.current, panel.current) || returnFocus(document.querySelector<HTMLElement>("[data-agents-toggle]"), panel.current);
    setAgentsPanel(false);
  };
  // Asked for again while it still leaves, it is the same panel: it takes the keyboard again, from where it is now.
  const left = useRef(false);
  const from = useRef(opener);
  useEffect(() => {
    if (!open) return void (left.current = true);
    if (left.current) from.current = focusOpener() ?? from.current;
    left.current = false;
    if (!takeAgentsKeyboard()) return;
    // A mouse press on the title's count leaves the keyboard on it: every other way in was a key or the search, so it comes in.
    if (from.current?.matches("[data-agents-toggle]:not(:focus-visible)")) return;
    // After the search has closed and given the keyboard back to where it was.
    const timer = setTimeout(() => panel.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true }));
    return () => clearTimeout(timer);
  }, [open]);
  /** Escape closes the panel, the last thing to hear it: a field, a menu or a dialog of the panel has it first, and no agent gets it. */
  const onEscape = (e: ReactKeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (e.key !== "Escape" || e.defaultPrevented || !panel.current?.contains(target) || target.closest("input, textarea, [contenteditable]")) return;
    e.preventDefault();
    e.stopPropagation();
    closePanel();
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
  const elsewhere = useElsewhere(filter, query);
  // The folds last while the dropdown is mounted: the other tab and back keeps them.
  const folded = useFolds();
  // The second tab's figure: who asks to be looked at.
  const busyElsewhere = elsewhere.counts.waiting + elsewhere.counts.working;
  const searchLabel = view === "agents" ? t.searchAgents : t.searchProjects;

  return (
    <aside
      ref={panelRefs}
      data-agents-panel=""
      onKeyDown={onEscape}
      data-state={open ? "open" : "closed"}
      data-instant={(open ? openedAtOnce : unpointed()) ? "" : undefined}
      inert={!open}
      aria-label={t.title}
      className={cn("dp-glass-strong absolute z-30 flex w-84 origin-top-right flex-col overflow-hidden rounded-xl p-2", PANEL_MOTION)}
      // A dropdown: as tall as its content, down to the lane's foot at most, or one gap above the Resume offer.
      style={{ right: LANE_RIGHT, top: LANE_TOP, maxHeight: `calc(100% - ${LANE_TOP + (offerRoom === null ? LANE_BOTTOM : offerRoom + FLOAT_INSET)}px)` }}
    >
      <Tabs value={view} onValueChange={(next) => setAgentsView(next as AgentsPanelView)} className="min-h-0 flex-1 gap-0">
        <div className="flex shrink-0 items-center gap-1">
          <TabsList aria-label={t.views} className="h-8 flex-1">
            <TabsTrigger value="agents" data-view="agents" className={SWITCH_SEGMENT}>
              {t.hereView}
            </TabsTrigger>
            <TabsTrigger value="projects" data-view="projects" className={SWITCH_SEGMENT}>
              {t.projectsView}
              {busyElsewhere > 0 && <span className="font-mono text-xs text-dp-text-3 tabular-nums">{busyElsewhere}</span>}
            </TabsTrigger>
          </TabsList>
          <IconButton label={t.closePanel} onClick={closePanel}>
            <X />
          </IconButton>
        </div>
        <div className="flex h-8 shrink-0 items-center gap-2 pl-2">
          <span data-sidebar-lead className="min-w-0 truncate text-xs text-dp-text-2">
            <Figures text={t.active(view === "agents" ? tree.active : elsewhere.active)} />
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-0.5">
            {/* Pause all and Resume all act on the canvas on screen: not on the other projects' tab. */}
            {view === "agents" && <AgentsActions />}
            <FoldMenu />
            <IconButton ref={searchToggle} label={t.search} aria-expanded={searching} onClick={() => (searching ? closeSearch() : setSearching(true))}>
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
              aria-label={searchLabel}
              placeholder={searchLabel}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                // The field's Escape is its own: it closes the search, never the panel or a dialog under it.
                e.stopPropagation();
                closeSearch();
              }}
              className="h-7 text-xs"
            />
            <IconButton label={t.closeSearch} onClick={closeSearch}>
              <X />
            </IconButton>
          </div>
        )}
        <TabsContent value="agents" className="flex min-h-0 flex-1 flex-col">
          <AgentsTree tree={tree} filter={filter} query={query} folded={folded} />
        </TabsContent>
        <TabsContent value="projects" className="flex min-h-0 flex-1 flex-col">
          <ProjectsList elsewhere={elsewhere} filter={filter} query={query} folded={folded} />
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
        {/* The canvas on screen's, as Pause all: not on the other projects' tab. */}
        {view === "agents" && <CloseFinishedButton />}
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

/** Pause all and Resume all (the canvas on screen's terminals, as they always were). */
function AgentsActions() {
  const t = useMessages(agentsMessages).panel;
  const nodeIds = useCanvas((s) => s.nodeIds);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const pausedAt = useStore(pausedStore, (s) => s.pausedAt);
  // What Pause all and Resume all would act on, read as the broadcast reads it: running agents at work, running agents at rest.
  const facts = nodeIds.flatMap((id) => {
    const payload = terminalOf(nodes[id]);
    if (!payload || payload.oneShot) return [];
    return [{ agent: payload.agent, running: statuses[id]?.state === "running", activity: activities[id]?.activity, chat: payload.engine !== undefined, paused: pausedAt[id] !== undefined }];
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
    </>
  );
}

/** The fold actions of the tree on screen. */
function FoldMenu() {
  const t = useMessages(agentsMessages).panel;
  return (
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
  );
}

/*
 * The tree's folds: a group, the "No group" section, the Fleets and another canvas, each unfolded until the person folds
 * it; the folds last while the dropdown is mounted. A store, not a component's state: "Collapse all" in the actions' menu
 * reaches the tree beside it.
 */
let folds: ReadonlySet<string> = new Set();
const foldListeners = new Set<() => void>();
let knownKeys: string[] = [];
const setFolds = (next: ReadonlySet<string>) => {
  folds = next;
  foldListeners.forEach((listen) => listen());
};
const foldStore = {
  // The tab on screen's sections only: the other tab keeps its folds.
  collapseAll: () => setFolds(new Set([...folds, ...knownKeys])),
  expandAll: () => setFolds(new Set([...folds].filter((key) => !knownKeys.includes(key)))),
  toggle: (key: string) => {
    const next = new Set(folds);
    if (!next.delete(key)) next.add(key);
    setFolds(next);
  },
};

function useFolds(): ReadonlySet<string> {
  const [, rerender] = useState(0);
  useEffect(() => {
    const listen = () => rerender((n) => n + 1);
    foldListeners.add(listen);
    return () => {
      foldListeners.delete(listen);
      // Each dropdown opens on the default folds.
      if (foldListeners.size === 0) folds = new Set();
    };
  }, []);
  return folds;
}

/** The filters and their figures, the same on both tabs: the choice holds across them. */
function FilterChips({ filter, counts }: { filter: PanelFilter; counts: Record<PanelFilter, number> }) {
  const t = useMessages(agentsMessages).panel;
  return (
    <ToggleGroup
      type="single"
      aria-label={t.filters}
      value={filter}
      // One filter is always on: pressing it again keeps it.
      onValueChange={(id) => id && setAgentsFilter(id as PanelFilter)}
      spacing={0.5}
      className="w-full shrink-0 flex-wrap py-2"
    >
      {PANEL_FILTERS.map(({ id, label }) => (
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
          <span className="font-mono text-xs text-dp-text-3 tabular-nums">{counts[id]}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function AgentsTree({ tree, filter, query, folded }: { tree: SessionsTree; filter: PanelFilter; query: string; folded: ReadonlySet<string> }) {
  const t = useMessages(agentsMessages).panel;
  const projectId = useProjects((s) => s.activeId);
  const now = useNow(15_000);
  const canvases = canvasesOf(tree.others);
  // "Collapse all" reaches the tree on screen: this tab's sections are the ones it can name.
  knownKeys = [...tree.sections.map((s) => s.id ?? OUTSIDE), ...(tree.allFleets > 0 ? [FLEETS] : []), ...canvases.map((c) => canvasKey(c.workspaceId))];
  const empty = tree.shown > 0 ? null : query.trim() !== "" ? t.noMatch : tree.total > 0 ? t.noneInFilter : t.none;
  return (
    <>
      <FilterChips filter={filter} counts={tree.counts} />
      {/* A native scroller: the panel has only a max-height, and a ScrollArea's viewport needs a definite one. */}
      <div data-sessions-tree className="min-h-0 flex-1 overflow-y-auto">
        {tree.sections.map((section) => {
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
                  onClick={() => foldStore.toggle(sectionKey)}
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
                    <Fragment key={a.id}>
                    <AgentRow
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
                    <Subagents rows={a.subagents} onOpen={(s) => focusNode(s.elementId ?? a.id)} />
                    </Fragment>
                  ))}
                </div>
              )}
            </section>
          );
        })}
        {tree.fleets.length > 0 && (
          <section className="not-first:mt-1">
            <Button
              type="button"
              variant="ghost"
              data-section={FLEETS}
              aria-expanded={!folded.has(FLEETS)}
              onClick={() => foldStore.toggle(FLEETS)}
              className={cn(SECTION_ROW, "w-full pr-1")}
            >
              <ChevronDown className={cn(CHEVRON, folded.has(FLEETS) && "-rotate-90")} />
              {/* A group's bar's room: the Fleets' label lines up with the groups'. */}
              <span aria-hidden className="w-2 shrink-0" />
              <span className="font-medium text-dp-text">{t.fleets}</span>
              <span className="ml-auto font-mono text-xs text-dp-text-2 tabular-nums">{tree.allFleets}</span>
            </Button>
            {!folded.has(FLEETS) && (
              <div className={LEVEL}>
                {tree.fleets.map((fleet) => (
                  <Fragment key={fleet.id}>
                    <FleetRow id={fleet.id} name={fleet.name} />
                    <Subagents rows={fleet.subagents} onOpen={(s) => focusNode(s.elementId ?? fleet.id)} />
                  </Fragment>
                ))}
              </div>
            )}
          </section>
        )}
        {canvases.map(({ workspaceId, name, rows }) => {
          const sectionKey = canvasKey(workspaceId);
          const sectionOpen = !folded.has(sectionKey);
          return (
            <section key={sectionKey} data-canvas-section={workspaceId} className="not-first:mt-1">
              <Button
                type="button"
                variant="ghost"
                data-section={sectionKey}
                aria-expanded={sectionOpen}
                onClick={() => foldStore.toggle(sectionKey)}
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
                    <ElsewhereRow key={row.id} row={row} projectId={projectId} />
                  ))}
                </div>
              )}
            </section>
          );
        })}
        {empty && <p className="py-4 text-center text-xs text-dp-text-2">{empty}</p>}
      </div>
    </>
  );
}

/** The open project's other canvases, in the order their rows come (their tabs'), each with its rows. */
function canvasesOf(rows: readonly SessionRow[]): { workspaceId: string; name: string; rows: SessionRow[] }[] {
  const canvases: { workspaceId: string; name: string; rows: SessionRow[] }[] = [];
  for (const row of rows) {
    const canvas = canvases.find((c) => c.workspaceId === row.workspaceId);
    if (canvas) canvas.rows.push(row);
    else canvases.push({ workspaceId: row.workspaceId, name: row.workspaceName, rows: [row] });
  }
  return canvases;
}

/** The other tab: the same filters over each other project with an active agent; a row opens its project on the agent. */
function ProjectsList({ elsewhere, filter, query, folded }: { elsewhere: Elsewhere; filter: PanelFilter; query: string; folded: ReadonlySet<string> }) {
  const t = useMessages(agentsMessages).panel;
  knownKeys = elsewhere.projects.map((p) => projectKey(p.id));
  const empty = elsewhere.projects.length > 0 ? null : elsewhere.total === 0 ? t.noneElsewhere : query.trim() !== "" ? t.noMatch : t.noneInFilter;
  return (
    <>
      <FilterChips filter={filter} counts={elsewhere.counts} />
      <div data-sessions-tree className="min-h-0 flex-1 overflow-y-auto">
        {elsewhere.projects.map((project) => {
          const key = projectKey(project.id);
          const open = !folded.has(key);
          return (
            <section key={project.id} data-project-section={project.id} className="not-first:mt-1">
              <Button type="button" variant="ghost" data-section={key} aria-expanded={open} onClick={() => foldStore.toggle(key)} className={cn(SECTION_ROW, "w-full pr-1")}>
                <ChevronDown className={cn(CHEVRON, !open && "-rotate-90")} />
                <Folder aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
                <span className="truncate font-medium text-dp-text">{project.name}</span>
                <span className="ml-auto font-mono text-xs text-dp-text-2 tabular-nums">{project.rows.length}</span>
              </Button>
              {open && (
                <div className={LEVEL}>
                  {project.rows.map((row) => (
                    <ElsewhereRow key={row.id} row={row} projectId={project.id} acts />
                  ))}
                </div>
              )}
            </section>
          );
        })}
        {empty && <p className="py-4 text-center text-xs text-dp-text-2">{empty}</p>}
      </div>
    </>
  );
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
 * An agent of another canvas: its dot, its name and mark, then its state's word. A click goes there, by the waiting
 * chip's way (`goToPlane`). `acts`, another project's: Pause, Resume and Close too, in the word's place on hover as in
 * the rows of the canvas on screen, done without going there.
 */
function ElsewhereRow({ row, projectId, acts = false }: { row: SessionRow; projectId: string | null; acts?: boolean }) {
  const t = useMessages(agentsMessages).panel;
  const pill = useRowPill(row.id);
  const meta = AGENTS[row.agent];
  const go = () => void goToPlane({ projectId, workspaceId: row.workspaceId, nodeId: row.id }, row.name).catch((error: unknown) => console.warn("agent not reached", error));
  return (
    <>
    <div className={cn("relative", acts && "group")}>
    <Hint label={t.goTo(row.name, row.workspaceName)}>
      <Button
        type="button"
        variant="ghost"
        data-session-row={row.id}
        onClick={go}
        className={cn(GO_ROW, "pr-1")}
      >
        {pill && <StatusDot state={DOT_OF_TONE[pill.tone]} label={pill.label} />}
        <span className="min-w-0 truncate text-dp-text">{row.name}</span>
        {row.fleet ? <Network aria-hidden className="size-3.5 shrink-0 text-dp-text-2" /> : <meta.Icon aria-hidden className="size-3.5 shrink-0" />}
        <span className={cn(STATUS_TEXT, "ml-auto", acts && "group-hover:opacity-0 group-focus-within:opacity-0")}>{pill?.label}</span>
      </Button>
    </Hint>
    {acts && <ElsewhereActs id={row.id} workspaceId={row.workspaceId} name={row.name} />}
    </div>
    {/* Its card is on a canvas not on screen: the row goes to the agent that runs it. */}
    <Subagents rows={row.subagents} onOpen={go} />
    </>
  );
}

/** What can be done to an agent of another project from its row, over its end: its canvas is read first, and never shown. */
function ElsewhereActs({ id, workspaceId, name }: { id: string; workspaceId: string; name: string }) {
  const t = useMessages(agentsMessages).agentRow;
  const failed = useMessages(agentsMessages).elsewhereActFailed;
  const payload = useNodes((s) => terminalOf(s.nodes[id])) ?? terminalOf(knownNode(id));
  const status = useTerminalStatus(id);
  const activity = useActivity(id);
  const paused = useStore(pausedStore, (s) => s.pausedAt[id] !== undefined);
  const facts = payload && { paused, agent: payload.agent, running: status.state === "running", activity: activity?.activity, chat: payload.engine !== undefined };
  const act = (run: () => unknown) => () =>
    void reachAgentOn(workspaceId, id)
      .then((there) => there && run())
      .catch((error: unknown) => toastError(failed(name), { error }));
  return (
    <span
      data-row-actions
      className="pointer-events-none absolute inset-y-0 right-1 flex items-center gap-0.5 opacity-0 transition-[opacity] duration-(--dp-dur-fast) ease-(--dp-ease-out) group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-focus-within:transition-none"
    >
      {facts && canPause(facts) && (
        <HeaderButton label={t.pause(name)} onClick={act(() => pauseAgents([id], "person"))}>
          <Pause />
        </HeaderButton>
      )}
      {facts && canResume(facts) && (
        <HeaderButton label={t.resume(name)} onClick={act(() => resumeAgent(id))}>
          <Play />
        </HeaderButton>
      )}
      <HeaderButton label={t.close(name)} onClick={() => void requestCloseOn(workspaceId, id).catch((error: unknown) => toastError(failed(name), { error }))}>
        <X />
      </HeaderButton>
    </span>
  );
}

/** The sub-agents an agent's session runs itself, one level under its row. */
function Subagents({ rows, onOpen }: { rows?: readonly SubagentRow[]; onOpen: (row: SubagentRow) => void }) {
  const words = useMessages(agentsMessages).filters;
  if (!rows?.length) return null;
  return (
    <div className={LEVEL}>
      {rows.map((row) => (
        <Button key={row.id} type="button" variant="ghost" data-subagent-row={row.id} title={row.name} onClick={() => onOpen(row)} className={cn(GO_ROW, "pr-1")}>
          <StatusDot state={row.state} />
          <span className="min-w-0 truncate text-dp-text">{row.name}</span>
          <span className={cn(STATUS_TEXT, "ml-auto")}>{row.state === "working" ? words.working : words.done}</span>
        </Button>
      ))}
    </div>
  );
}
