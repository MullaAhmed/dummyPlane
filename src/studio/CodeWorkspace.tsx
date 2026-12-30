import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type SetStateAction } from "react";
import { ChevronDown, ChevronRight, Code2, Eye, File, Folder, PanelLeft, PanelTopOpen, PencilLine, Save, Search, X } from "lucide-react";
import { ICONS } from "@/commands/icons";
import { useStore } from "zustand";
import { openPalette } from "@/commands/paletteState";
import { commandContext } from "@/commands/registry";
import { BranchMenu, ChangesName, ChangesTab, Distance, Problem, PushButton, useRepository } from "@/git/GitWindow";
import { enterGitWindow, gitWindowStore } from "@/git/gitWindowStore";
import { HistoryTab } from "@/git/HistoryTab";
import { gitMessages } from "@/git/messages";
import { useMessages } from "@/i18n";
import { studioTree, type TreeEntry } from "@/ipc/studio";
import { logError } from "@/lib/errorToast";
import { useSplitSize } from "@/lib/split";
import { saveFileAsUser } from "@/library/mine";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { SIDE_WIDTH, SideColumn } from "@/components/SideColumn";
import { EmptyPane } from "@/settings/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AccentButton, Hint, HintedButton, IconButton, QuietButton } from "@/shell/buttons";
import { laneInDock } from "@/shell/layout";
import { useWorkWindowPlace } from "@/shell/lane";
import { CutHint } from "@/review/PathTail";
import { useProjects } from "@/store/projects";
import { CodeEditor } from "./CodeEditor";
import { insertFileNode } from "./insert";
import { isDirty as sessionIsDirty } from "./fileSession";
import { isMarkdown, renderMarkdown } from "./markdown";
import { studioMessages } from "./messages";
import { BAR_FIELD, DecisionBar, DiskBanner, errorText, OVER_THE_FILE } from "./parts";
import { inProject, useBranch } from "./repository";
import { useDiskWatch, useSaveKey } from "./sessionEffects";
import { closeStudio, closeTab, editFile, isDirty, openFile, openStudio, saveFile, showStudioView, useStudio, type StudioTab, type StudioView } from "./studioStore";
import { ancestors, baseName, buildTree, toggle, visibleRows, type TreeNode, type TreeRow } from "./tree";

/** The tree shows this many lines at most, and says so; the filter finds the others. */
const MAX_ROWS = 2000;

/** A tab of the page's head: its underline on the head's own hairline, its focus ring round the word, not the row. */
const HEAD_TAB = "h-7.75 group-data-horizontal/tabs:after:bottom-[-11px]";

/** The page's left column, the tree's and the changed files': one width, the person's to set, kept under this name. */
const CODE_SPLIT = "code-side";

/** Whether the tree shows, kept for the next time: only "no" is written. */
const TREE_KEY = "dp.code.tree";
const treeWasOpen = () => {
  try {
    return localStorage.getItem(TREE_KEY) !== "closed";
  } catch {
    return true;
  }
};
const keepTree = (open: boolean) => {
  try {
    if (open) localStorage.removeItem(TREE_KEY);
    else localStorage.setItem(TREE_KEY, "closed");
  } catch {
    // No storage: it holds for this session.
  }
};

/**
 * The code workspace (issue #49): a workspace tab whose page is an IDE instead
 * of a canvas. The files of the active project, browsed and edited, its changes and its history; its open
 * files stay when another tab is shown. It fills the docked frame (shell/ProjectView.tsx): one head row, level with the
 * Chat view's, then a column at the left and the page beside it, parted by hairlines.
 */
export function CodeWorkspace() {
  const project = useProjects((s) => s.projects.find((p) => p.id === s.activeId)?.id ?? null);
  useEffect(() => {
    if (!project) return;
    openStudio(project);
    return closeStudio;
  }, [project]);
  const open = useStudio((s) => s.project);
  return open && open === project ? <StudioContent project={open} /> : null;
}

function StudioContent({ project }: { project: string }) {
  const t = useMessages(studioMessages);
  const git = useMessages(gitMessages);
  const lane = laneInDock(useWorkWindowPlace());
  const name = useProjects((s) => s.projects.find((p) => p.id === project)?.name) ?? "";
  const folder = useProjects((s) => s.projects.find((p) => p.id === project)?.path) ?? "";
  const tabs = useStudio((s) => s.tabs);
  const active = useStudio((s) => s.active);
  const view = useStudio((s) => s.view);
  const tab = tabs.find((x) => x.path === active) ?? null;
  const tree = useTree(project);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [treeOpen, setTreeOpen] = useState(treeWasOpen);
  // The Markdown files read, not edited.
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  // The tab whose close asks about its unsaved changes, in the decision bar; the file's own question waits meanwhile.
  const [confirming, setConfirming] = useState<string | null>(null);

  // Stable: the tree's memoised rows take it.
  const open = useCallback((path: string) => {
    setExpanded((current) => new Set([...current, ...ancestors(path)]));
    void openFile(path);
  }, []);

  // A dialog over the workspace has its own Ctrl+S (the notes), or none.
  useSaveKey(() => {
    if (active && !document.querySelector('[role="dialog"]')) void saveFile(active, saveFileAsUser);
  });
  useDiskWatch(tab?.session ?? null);

  const toggleTree = () => {
    setTreeOpen(!treeOpen);
    keepTree(!treeOpen);
  };
  const files = view === "files";
  useTreeKey(() => files && toggleTree());

  // The branch and the count are the light read, kept fresh; the changes themselves are read when their view shows.
  const root = useRef<HTMLDivElement>(null);
  const branch = useBranch(folder);
  const repo = useRepository(folder, root, !files);
  const again = async () => void (await Promise.all([repo.again(), branch.look()]));
  const state = files ? null : repo.repo;
  const branchName = state?.branch ?? branch.status?.branch;
  const changed = view === "changes" && repo.repo ? repo.repo.files.length : (branch.status?.changed ?? 0);

  // Ctrl+Shift+B and the palette's Git window bring up the changes here, and give them the keyboard once read.
  const entering = useRef(false);
  const inRepository = branch.status !== null;
  useEffect(() => {
    if (!inRepository) return;
    gitWindowStore.setState({
      inPage: () => {
        if (view === "changes") return void enterGitWindow(root.current);
        entering.current = true;
        showStudioView("changes");
      },
    });
    return () => gitWindowStore.setState({ inPage: null });
  }, [inRepository, view]);
  useEffect(() => {
    if (!entering.current || view !== "changes" || !repo.repo) return;
    entering.current = false;
    enterGitWindow(root.current);
  }, [view, repo.repo]);

  return (
    <div
      ref={root}
      data-code-workspace
      role="region"
      aria-label={t.title(name)}
      // The whole frame, less an occupied lane where it fits (shell/layout.ts): the Agents panel floats over a page.
      className="flex min-w-0 flex-1 text-dp-text"
      style={{ paddingRight: lane }}
    >
      <PanelTabs value={view} onValueChange={(next) => showStudioView(next as StudioView)} className={cn("min-h-0 min-w-0 flex-1", lane > 0 && "border-r border-dp-line")}>
        <header data-code-head className="@container/head flex h-13 shrink-0 items-center gap-3 border-b border-dp-line pr-3 pl-2">
          <div className="flex shrink-0 items-center gap-1">
            {/* One name, its state in aria-pressed. The changes keep their list: it holds the commit. */}
            <IconButton data-tree-toggle label={t.tree} hint={`${t.tree} · Ctrl+B`} aria-pressed={files && treeOpen} disabled={!files} onClick={toggleTree}>
              <PanelLeft />
            </IconButton>
            <h2 className="px-1 text-(length:--text-ui) font-medium @max-3xl/head:sr-only">{t.page}</h2>
          </div>
          <span aria-hidden className="-ml-1 h-4.5 w-px shrink-0 bg-dp-line @max-3xl/head:hidden" />
          <PanelTabsList look="line" className="shrink-0 border-b-0">
            <PanelTabsTrigger value="files" className={HEAD_TAB}>
              {t.files}
            </PanelTabsTrigger>
            <PanelTabsTrigger value="changes" className={HEAD_TAB}>
              <ChangesName count={changed} />
            </PanelTabsTrigger>
            <PanelTabsTrigger value="history" className={HEAD_TAB}>
              {git.tabHistory}
            </PanelTabsTrigger>
          </PanelTabsList>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
            {files && tab && <FilePath tab={tab} />}
            {branchName !== undefined && (
              <span data-code-branch className="flex max-w-40 min-w-0 shrink-0">
                <BranchMenu path={folder} branch={branchName} onSwitched={again} onFailure={repo.setFailure} />
              </span>
            )}
            {state && <Distance repo={state} />}
          </div>
          {files
            ? tab && <FileActions tab={tab} read={read} setRead={setRead} />
            : (
                <span className="flex shrink-0 items-center gap-1">
                  <IconButton label={git.refresh} onClick={() => void again()}>
                    <ICONS.refresh />
                  </IconButton>
                  {state && <PushButton repo={state} pushing={repo.pushing} quiet={repo.failure?.pullFirst === true} onPush={() => void repo.push().then(branch.look)} />}
                </span>
              )}
        </header>
        {repo.shown && <Problem problem={repo.shown} place="band" path={folder} />}
        {/* Hidden, not unmounted, under the changes: the editor keeps its undo history and the tree its place. */}
        <PanelTabsContent value="files" forceMount className="min-h-0 flex-1 flex-row data-[state=inactive]:hidden">
          {treeOpen && <FileTree tree={tree} quiet={tab === null} active={active} expanded={expanded} setExpanded={setExpanded} onOpen={open} />}
          <section className="flex min-w-0 flex-1 flex-col">
            {tabs.length > 0 && <Tabs tabs={tabs} active={active} confirming={confirming} setConfirming={setConfirming} />}
            {tab ? <FilePane key={tab.path} tab={tab} onOpen={open} previewing={isMarkdown(tab.path) && read.has(tab.path)} asking={tabs.some((x) => x.path === confirming)} /> : <NoFile tree={tree} treeOpen={treeOpen} showTree={toggleTree} />}
          </section>
        </PanelTabsContent>
        {repo.repo && (
          // Hidden, not unmounted: a look at the files or the history keeps the message being written and the choices.
          <PanelTabsContent value="changes" forceMount className="min-h-0 flex-1 data-[state=inactive]:hidden">
            <ChangesTab
              path={folder}
              files={repo.repo.files}
              stamps={repo.repo.stamps}
              cut={repo.repo.truncated}
              refresh={repo.refresh}
              onChanged={() => void again()}
              onCommitted={() => {
                repo.committed();
                void branch.look();
              }}
              onFailure={repo.setFailure}
              page={{
                split: CODE_SPLIT,
                splitLabel: t.resize,
                open: (file) => {
                  const path = file.status === "deleted" ? null : inProject(branch.root, folder, file.path);
                  return path === null ? undefined : () => open(path);
                },
              }}
            />
          </PanelTabsContent>
        )}
        {!files && !repo.repo && (repo.error ? <Problem problem={repo.error} place="pane" path={folder} /> : <EmptyState grace>{git.reading}</EmptyState>)}
        {repo.repo && (
          <PanelTabsContent value="history" className="min-h-0 flex-1">
            <HistoryTab path={folder} refresh={repo.refresh} />
          </PanelTabsContent>
        )}
      </PanelTabs>
    </div>
  );
}

/** Ctrl+B puts the tree away and back, as it does the Chat view's list; a dialog over the page keeps its keys. */
function useTreeKey(toggle: () => void) {
  const now = useRef(toggle);
  now.current = toggle;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key?.toLowerCase() !== "b" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.defaultPrevented || event.repeat) return;
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      now.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);
}

/** The project's files as last read. */
interface Tree {
  /** Null while they are read. */
  entries: TreeEntry[] | null;
  /** The project has more entries than the list holds: said under the tree. */
  cut: boolean;
  error: string | null;
  refresh: () => void;
}

function useTree(project: string): Tree {
  const t = useMessages(studioMessages);
  const [entries, setEntries] = useState<TreeEntry[] | null>(null);
  const [cut, setCut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let alive = true;
    setEntries(null);
    setError(null);
    studioTree(project).then(
      (found) => {
        if (!alive) return;
        setCut(found.truncated);
        setEntries(found.entries);
      },
      (failure: unknown) => {
        if (!alive) return;
        logError(t.treeFailed, failure);
        setError(errorText(failure));
      },
    );
    return () => {
      alive = false;
    };
  }, [project, turn]);
  return { entries, cut, error, refresh: () => setTurn((n) => n + 1) };
}

/** The page with no file open: a way on, or why there is none. It speaks for the tree, which then says nothing itself. */
function NoFile({ tree, treeOpen, showTree }: { tree: Tree; treeOpen: boolean; showTree: () => void }) {
  const t = useMessages(studioMessages);
  if (tree.error !== null) return <InlineProblem title={t.treeFailed} error={tree.error} action={{ label: t.tryAgain, onClick: tree.refresh }} />;
  if (tree.entries === null) return <EmptyState grace>{t.readingTree}</EmptyState>;
  if (tree.entries.length === 0) return <EmptyPane icon={Folder} title={t.empty} />;
  return (
    <EmptyPane
      icon={Code2}
      title={t.pickFile}
      actions={
        <>
          {!treeOpen && (
            <Button size="sm" variant="ghost" className="text-dp-text-2" onClick={showTree}>
              <PanelLeft />
              {t.showTree}
            </Button>
          )}
          <Button size="sm" variant="outline" onMouseDown={(e) => e.preventDefault()} onClick={() => openPalette("goTo", commandContext())}>
            <Search />
            {t.findFile}
          </Button>
        </>
      }
    />
  );
}

interface FileTreeProps {
  tree: Tree;
  /** The page beside it says that it is read, empty or failed (`NoFile`): once is enough. */
  quiet: boolean;
  active: string | null;
  expanded: Set<string>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  onOpen: (path: string) => void;
}

function FileTree({ tree: { entries, cut: listCut, error, refresh }, quiet, active, expanded, setExpanded, onOpen }: FileTreeProps) {
  const t = useMessages(studioMessages);
  const width = useSplitSize(CODE_SPLIT) ?? SIDE_WIDTH;
  const [query, setQuery] = useState("");

  const tree = useMemo(() => buildTree(entries ?? []), [entries]);
  const rows = useMemo(() => visibleRows(tree, expanded, query), [tree, expanded, query]);
  const shown = useMemo(() => rows.slice(0, MAX_ROWS), [rows]);
  const filtering = query.trim() !== "";

  // The tree is one tab stop (APG tree view, P2-15): the row last focused, else the open file's, else the first.
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const treeBox = useRef<HTMLDivElement>(null);
  const has = (path: string | null) => path !== null && shown.some((row) => row.node.path === path);
  const stopPath = has(focusPath) ? focusPath : has(active) ? active : (shown[0]?.node.path ?? null);

  const activate = useCallback(
    (node: TreeNode) => (node.kind === "dir" ? setExpanded((current) => toggle(current, node.path)) : onOpen(node.path)),
    [setExpanded, onOpen],
  );

  const moveTo = (index: number) => {
    const target = Math.max(0, Math.min(index, shown.length - 1));
    setFocusPath(shown[target].node.path);
    treeBox.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[target]?.focus();
  };

  /** The tree's keys: Up, Down, Home and End move; Right opens a folder or enters it; Left closes it or goes to its parent. Enter is the row's click. */
  const onTreeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const at = shown.findIndex((row) => row.node.path === (e.target as HTMLElement).dataset.path);
    if (at < 0) return;
    const { node, depth, expanded: isOpen } = shown[at];
    const folder = node.kind === "dir";
    let to: number | undefined;
    if (e.key === "ArrowDown") to = at + 1;
    else if (e.key === "ArrowUp") to = at - 1;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = shown.length - 1;
    else if (e.key === "ArrowRight") {
      // While filtering, every folder is open: Right only goes in.
      if (folder && !isOpen) setExpanded((current) => toggle(current, node.path));
      else if (folder && shown[at + 1]?.depth === depth + 1) to = at + 1;
    } else if (e.key === "ArrowLeft") {
      if (folder && isOpen && !filtering) setExpanded((current) => toggle(current, node.path));
      else for (let k = at - 1; k >= 0 && to === undefined; k--) if (shown[k].depth < depth) to = k;
    } else return;
    e.preventDefault();
    if (to !== undefined) moveTo(to);
  };

  return (
    <SideColumn splitKey={CODE_SPLIT} label={t.resize} data-files>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-dp-line pr-1.5 pl-2">
        <span className="relative min-w-0 flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-dp-text-3" />
          <Input
            aria-label={t.filterLabel}
            placeholder={t.filterPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={cn(BAR_FIELD, "pl-7")}
          />
        </span>
        <IconButton label={t.refresh} onClick={refresh}>
          <ICONS.refresh />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {quiet && (error !== null || entries === null || entries.length === 0) ? null : error !== null ? (
          <InlineProblem place="list" title={t.treeFailed} next={t.treeNext} error={error} />
        ) : entries === null ? (
          <EmptyState place="list" grace>{t.readingTree}</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState place="list">{filtering ? t.noMatch : t.empty}</EmptyState>
        ) : (
          <>
            <div
              ref={treeBox}
              role="tree"
              aria-label={t.files}
              onKeyDown={onTreeKey}
              onFocus={(e) => e.target.dataset.path !== undefined && setFocusPath(e.target.dataset.path)}
            >
              {shown.map((row) => (
                <TreeItem key={row.node.path} row={row} active={active} tabbable={row.node.path === stopPath} cut={mayBeCut(row.node.name, row.depth, width)} onActivate={activate} />
              ))}
            </div>
            {/* The cut is said: a file past it is not missing, the filter finds it (P2-52). */}
            {rows.length > MAX_ROWS && <EmptyState place="list">{t.treeCut(MAX_ROWS)}</EmptyState>}
            {/* The project's own cut: the filter only searches what was listed, so it says so. */}
            {listCut && <EmptyState place="list">{t.treeListCut(entries.length)}</EmptyState>}
          </>
        )}
      </div>
    </SideColumn>
  );
}

/**
 * Whether a row's name may not fit the tree, `room` wide: its indent, chevron and icon, then a
 * width over what a 14 px name takes, 9 px a Latin character and 15 px any other (a CJK glyph is
 * a full em), scrollbar aside. A row that surely fits needs no hint: up to 2000 rows would each
 * carry a tooltip's machinery for nothing (P2-59).
 */
const mayBeCut = (name: string, depth: number, room: number) => {
  let width = 0;
  for (const char of name) width += char.charCodeAt(0) < 0x80 ? 9 : 15;
  return 8 + depth * 12 + 44 + 8 + width > room - 16;
};

/**
 * A row of the tree, not a control: role="treeitem", and up to 2000 of them, kept to the bare element.
 * Memoised: moving the keyboard draws the two rows whose tab stop changes, not the whole tree
 * (`active` is the open file's path, which changes only when another file opens).
 * The path shows in the app's hint when the name is cut, never in a native title (P2-20).
 */
const TreeItem = memo(function TreeItem({ row, active, tabbable, cut, onActivate }: { row: TreeRow; active: string | null; tabbable: boolean; cut: boolean; onActivate: (node: TreeNode) => void }) {
  const { node, depth, expanded: isOpen, size, position } = row;
  const item = (
    <button
      type="button"
      role="treeitem"
      aria-level={depth + 1}
      aria-setsize={size}
      aria-posinset={position}
      aria-expanded={node.kind === "dir" ? isOpen : undefined}
      aria-selected={node.path === active}
      tabIndex={tabbable ? 0 : -1}
      data-path={node.path}
      onClick={() => onActivate(node)}
      className={cn(
        "flex h-7 w-full items-center gap-1 pr-2 text-left text-(length:--text-ui) text-dp-text-2 hover:bg-dp-hover hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset [&_svg]:size-4 [&_svg]:shrink-0",
        node.path === active && "bg-dp-accent-soft text-dp-text hover:bg-dp-accent-soft dp-on-soft",
      )}
      style={{ paddingLeft: 8 + depth * 12 }}
    >
      {node.kind === "dir" ? (
        <>
          {isOpen ? <ChevronDown className="text-dp-text-3" /> : <ChevronRight className="text-dp-text-3" />}
          <Folder className="text-dp-text-3" />
        </>
      ) : (
        <>
          <span className="w-4 shrink-0" />
          <File className="text-dp-text-3" />
        </>
      )}
      <span className="ml-1 truncate">{node.name}</span>
    </button>
  );
  return cut ? <CutHint label={node.path}>{item}</CutHint> : item;
});

interface TabsProps {
  tabs: StudioTab[];
  active: string | null;
  confirming: string | null;
  setConfirming: (path: string | null) => void;
}

function Tabs({ tabs, active, confirming, setConfirming }: TabsProps) {
  const t = useMessages(studioMessages).unsaved;
  const pending = tabs.find((x) => x.path === confirming);

  const close = (tab: StudioTab) => {
    if (isDirty(tab)) setConfirming(tab.path);
    else closeTab(tab.path);
  };

  return (
    // The decision bar asking about a tab's unsaved changes lies over the editor's top edge, under the tabs
    // (`OVER_THE_FILE`): the code under the pointer never moves down to make room for it. It covers the file's
    // own question, in the same bar at the same place (`FilePane`): one question at a time.
    <div className="relative shrink-0">
      {/* Documents that open and close, not a view switcher: buttons, the one shown aria-current (P2-15). */}
      <div data-doc-strip className="flex h-10 shrink-0 items-stretch overflow-x-auto border-b border-dp-line">
        {tabs.map((tab) => (
          <TabItem key={tab.path} tab={tab} active={tab.path === active} onClose={() => close(tab)} />
        ))}
      </div>
      {pending && (
        // The window's own question in a bar (QuitPrompt's dialog): the same words, the same order.
        <DecisionBar question={t.title(baseName(pending.path))} className={OVER_THE_FILE}>
          <QuietButton size="sm" onClick={() => setConfirming(null)}>
            {t.cancel}
          </QuietButton>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              setConfirming(null);
              closeTab(pending.path);
            }}
          >
            {t.discard}
          </Button>
          <AccentButton
            size="sm"
            onClick={async () => {
              setConfirming(null);
              if (await saveFile(pending.path, saveFileAsUser)) closeTab(pending.path);
              // A conflict: its file is shown, and the bar asks about its disk.
              else void openFile(pending.path);
            }}
          >
            {t.save}
          </AccentButton>
        </DecisionBar>
      )}
    </div>
  );
}

/**
 * An open file's tab stays custom, built from two Buttons side by side: the document's and its
 * close button. Radix Tabs has no place for a second control inside a trigger, and a strip of
 * documents that open, close and middle-click away is not a view switcher: no tab roles.
 */
function TabItem({ tab, active, onClose }: { tab: StudioTab; active: boolean; onClose: () => void }) {
  const t = useMessages(studioMessages);
  const name = baseName(tab.path);
  const dirty = useStore(tab.session, sessionIsDirty);
  // Opened from the tree or the search, its tab may be past the strip's edge.
  const item = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) item.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <div
      ref={item}
      data-tab={tab.path}
      onAuxClick={(e) => e.button === 1 && onClose()}
      className={cn(
        "relative flex shrink-0 items-center text-dp-text-2 transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text",
        // The line of the page's own tabs, right above.
        active && "text-dp-text after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-dp-accent",
      )}
    >
      {/* The path is in the document's own hint, as the close button's is in its: one kind of tooltip, on focus too. */}
      <HintedButton
        hint={tab.path}
        variant="ghost"
        aria-current={active ? "page" : undefined}
        onClick={() => void openFile(tab.path)}
        className="h-full gap-2 rounded-none bg-transparent pr-1 pl-3 text-(length:--text-ui) font-normal text-current hover:bg-transparent hover:text-current focus-visible:ring-inset active:scale-100"
      >
        <span className="max-w-48 truncate">{name}</span>
        {/* The pencil is for the eye (no dot: the round dot is an agent's mark, and the words would not fit a tab);
            its words are read with the name, and shown over the file itself. */}
        {dirty && <PencilLine data-dirty aria-hidden className="size-3 shrink-0 text-dp-text-2" />}
        {dirty && <span className="sr-only">{t.modified}</span>}
      </HintedButton>
      {/* IconButton is 28 px, too large beside a tab's name: this one is the kit's `icon-xs` made from the same HintedButton. */}
      <HintedButton hint={t.closeTab(name)} variant="ghost" size="icon-xs" aria-label={t.closeTab(name)} onClick={onClose} className="mr-1 text-dp-text-3 hover:text-dp-text">
        <X />
      </HintedButton>
    </div>
  );
}

/** The open file's path and whether it waits to be saved, in the page's head; short of room the path gives way. */
function FilePath({ tab }: { tab: StudioTab }) {
  const t = useMessages(studioMessages);
  const dirty = useStore(tab.session, sessionIsDirty);
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      <span data-file-path className="min-w-0 truncate font-mono text-dp-text-3">
        {tab.path}
      </span>
      {/* Its pencil stays on the tab. */}
      {dirty && <span className="shrink-0 text-dp-text-2 @max-3xl/head:sr-only">{t.modified}</span>}
    </span>
  );
}

/** What is done with the open file, at the head's right end: nothing until it is read. */
function FileActions({ tab, read, setRead }: { tab: StudioTab; read: ReadonlySet<string>; setRead: Dispatch<SetStateAction<ReadonlySet<string>>> }) {
  const t = useMessages(studioMessages);
  const { disk, file, loading, refused, saving } = useStore(tab.session);
  const dirty = useStore(tab.session, sessionIsDirty);
  if (loading || !file || refused) return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {isMarkdown(tab.path) && <ToolbarButton icon={<Eye />} label={t.preview} hint={t.previewTitle} active={read.has(tab.path)} onClick={() => setRead((current) => toggle(current as Set<string>, tab.path))} />}
      {/* Where it goes is not in the word: the hint says it. */}
      <ToolbarButton icon={<PanelTopOpen />} label={t.insert} hint={t.insertTitle} onClick={() => void insertFileNode(tab.path)} />
      <Hint label={t.save} side="bottom">
        {/* While the disk's question stands, Compare is the one primary: Save, which that question is about, takes the outline (audit 3 F-67). */}
        <AccentButton size="sm" variant={disk ? "outline" : undefined} disabled={!dirty || saving} onClick={() => void saveFile(tab.path, saveFileAsUser)}>
          <Save />
          {saving ? t.saving : t.saveLabel}
        </AccentButton>
      </Hint>
    </span>
  );
}

function FilePane({ tab, onOpen, previewing, asking }: { tab: StudioTab; onOpen: (path: string) => void; previewing: boolean; asking: boolean }) {
  const t = useMessages(studioMessages);
  const { draft, disk, error, failedTo, file, loading, refused, revision, reload } = useStore(tab.session);

  if (loading || !file) return <EmptyState grace>{t.readingFile}</EmptyState>;
  if (refused) return <InlineProblem title={t.readFailed(tab.path)} next={t.readNext} error={refused} />;
  return (
    <>
      {/* The disk's question stands until answered, the file edited under it: in the flow, so a bar that wraps never
          covers the code. A tab's close question takes its place meanwhile (`Tabs`): kept in its room, out of sight. */}
      {disk && <DiskBanner session={tab.session} disk={disk} onDrop={() => closeTab(tab.path)} className={cn(asking && "invisible")} />}
      {error && (
        <InlineProblem
          place="band"
          role="status"
          title={failedTo === "reload" ? t.reloadFailed(tab.path) : t.saveFailed(tab.path)}
          next={failedTo === "reload" ? t.reloadNext : t.saveNext}
          error={error}
          action={{ label: t.tryAgain, onClick: () => void (failedTo === "reload" ? reload() : saveFile(tab.path, saveFileAsUser)) }}
        />
      )}
      <div className="min-h-0 flex-1 overflow-hidden">
        {previewing && (
          <div data-preview className="h-full overflow-auto text-sm leading-relaxed">
            {/* A column to read, not the window's width. */}
            <div className="mx-auto max-w-3xl px-6 py-6">{renderMarkdown(draft, { from: tab.path, openFile: onOpen })}</div>
          </div>
        )}
        {/* Hidden, not unmounted, under the preview: the editor keeps its undo history, its cursor and its scroll (P2-49). */}
        <div className={cn("h-full", previewing && "hidden")}>
          <CodeEditor
            path={tab.path}
            text={draft}
            revision={revision}
            onChange={(content) => editFile(tab.path, content)}
            onSave={() => void saveFile(tab.path, saveFileAsUser)}
          />
        </div>
      </div>
    </>
  );
}

/** A tool of the page's head: a quiet Button, the one turned on in the accent's tint; its icon alone when the head is short of room. */
function ToolbarButton({ icon, label, hint, active, ...props }: ComponentProps<typeof Button> & { icon: ReactNode; label: string; hint: string; active?: boolean }) {
  return (
    <Hint label={hint} side="bottom">
      <Button variant="ghost" size="sm" aria-pressed={active} className={cn("text-dp-text-2", active && "bg-dp-accent-soft text-dp-text hover:bg-dp-accent-soft")} {...props}>
        {icon}
        <span className="@max-3xl/head:sr-only">{label}</span>
      </Button>
    </Hint>
  );
}
