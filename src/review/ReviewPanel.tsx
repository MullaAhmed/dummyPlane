import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject } from "react";
import { FileDiff, RotateCw, X } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger, PanelToggleItem } from "@/components/PanelTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { sendToAgents } from "@/agents/broadcast";
import { AGENTS } from "@/agents/catalog";
import { reviewChanges, reviewDefaultBase, reviewFileDiff, reviewFiles, reviewReadFile, type ChangedFile, type FileText } from "@/ipc/review";
import { gitLine, gitRefusal } from "@/git/problems";
import { openTerminalIn, useCanOpenTerminal } from "@/git/terminal";
import { logError } from "@/lib/errorToast";
import { returnFocus, useOpener } from "@/lib/focusReturn";
import { cn } from "@/lib/utils";
import { focusTerminal } from "@/nodes/terminal/registry";
import { LANE_BOTTOM, LANE_TOP } from "@/shell/layout";
import { useWorkWindowPlace } from "@/shell/lane";
import { useKeepToastsOff } from "@/shell/toastLift";
import { messages, useMessages } from "@/i18n";
import { AccentButton, IconButton } from "@/shell/buttons";
import { sessionOf, useNodes } from "@/store/nodes";
import { DiffRow, FILE_STATUS, fileSummary, MAX_LINES, statusWords } from "./DiffRow";
import { CutHint, PathTail } from "./PathTail";
import { missionBranchFor, openRow, parseDiff, remarkRow, reviewMessage, rowKeys, type DiffLine, type Remark } from "./review";
import { reviewMessages } from "./messages";
import { reviewStore, useReview } from "./reviewStore";

/** The files tab lists this many paths at most; the filter finds the others. */
const MAX_FILES = 400;

/**
 * A row of a file list: the whole width, a hover step, the file being read in the accent's tint.
 * The fill snaps: a fade on rows the pointer sweeps leaves a trail of half-lit ones.
 */
const ROW =
  "flex h-7 w-full items-center gap-2 px-3 text-left text-(length:--text-ui) text-dp-text-2 hover:bg-dp-hover hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset";
const ROW_ON = "bg-dp-accent-soft text-dp-text hover:bg-dp-accent-soft";

/** A field of the panel: shadcn's Input at the panel's density. */
const FIELD = "h-7 rounded-md px-2 text-xs md:text-xs";

/** A read that failed, in the panel's words: `title` names what was being read, git's telling line is the detail. */
interface ReadProblem {
  title: string;
  next: string;
  line: string;
  /** Outside a repository: the panel offers a terminal in the folder, to run git init. */
  terminal: boolean;
}

function readProblem(title: string, failure: unknown): ReadProblem {
  const t = messages(reviewMessages).problem;
  const outside = gitRefusal(failure) === "notRepo";
  const problem = outside ? { title: t.notRepo, next: t.notRepoNext, terminal: true } : { title, next: t.next, terminal: false };
  logError(problem.title, failure);
  return { ...problem, line: gitLine(failure) };
}

function Problem({ problem, cwd }: { problem: ReadProblem; cwd: string }) {
  const t = useMessages(reviewMessages).problem;
  const canOpen = useCanOpenTerminal();
  return (
    <InlineProblem
      title={problem.title}
      next={problem.next}
      error={problem.line}
      action={problem.terminal && canOpen ? { label: t.terminal, onClick: () => openTerminalIn(cwd, () => reviewStore.getState().close()) } : undefined}
    />
  );
}

/** What an agent changed and its folder's files, with remarks sent back to it. */
export function ReviewPanel() {
  const nodeId = useReview((s) => s.nodeId);
  return nodeId ? <ReviewDrawer key={nodeId} nodeId={nodeId} /> : null;
}

function ReviewDrawer({ nodeId }: { nodeId: string }) {
  const t = useMessages(reviewMessages);
  const session = useNodes((s) => sessionOf(s.nodes[nodeId]));
  const [tab, setTab] = useState<"changes" | "files">("changes");
  // The base found, with the folder it was found in: a terminal moved to another repository never reads its changes
  // against the old one's base ("base not found") while the new one's is looked for.
  const [found, setFound] = useState<{ cwd: string; base: string | null } | undefined>(undefined);
  const [sinceBase, setSinceBase] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const cwd = session?.cwd;
  // undefined while it is looked for; null: none, the work is compared with HEAD only.
  const base = found && found.cwd === cwd ? found.base : undefined;

  useEffect(() => {
    if (!cwd) return;
    let alive = true;
    const mission = missionBranchFor(nodeId);
    if (mission) setFound({ cwd, base: mission });
    else reviewDefaultBase(cwd).then((branch) => alive && setFound({ cwd, base: branch }), () => alive && setFound({ cwd, base: null }));
    return () => {
      alive = false;
    };
  }, [nodeId, cwd]);

  // What opened it (a row's Review, the terminal's menu, what had the keyboard before the palette): Escape and Close
  // give the keyboard back to it, else to the terminal reviewed.
  const opener = useOpener();
  const aside = useRef<HTMLElement>(null);
  // A work window: the toasts keep off it (shell/toastLift.ts).
  const asideRef = useKeepToastsOff(aside);
  const place = useWorkWindowPlace();
  const dismiss = useCallback(() => {
    if (!returnFocus(opener, aside.current)) focusTerminal(nodeId);
    reviewStore.getState().close();
  }, [opener, nodeId]);

  useEffect(() => {
    // An Escape a menu, a dialog or a field already used is theirs.
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable === true;
      if (e.key === "Escape" && !e.defaultPrevented && !typing) dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismiss]);

  if (!session || !cwd) return null;
  const name = session.name || AGENTS[session.agent].label;
  const compared = sinceBase && base ? base : null;
  return (
    <aside
      ref={asideRef}
      data-review={nodeId}
      // A work window: under the bars, above the command band, beside an occupied lane where it fits (shell/layout.ts).
      className="dp-glass-strong absolute z-20 flex flex-col overflow-hidden rounded-xl text-dp-text"
      style={{ top: LANE_TOP, bottom: LANE_BOTTOM, right: place.right, width: place.width }}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
        <FileDiff className="size-4 shrink-0 text-dp-text-2" />
        <span className="shrink-0 text-sm font-medium">{t.title(name)}</span>
        <span className="min-w-0 truncate font-mono text-xs text-dp-text-3" title={cwd}>
          {cwd}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton label={t.refresh} onClick={() => setRefresh((n) => n + 1)}>
            <RotateCw />
          </IconButton>
          <IconButton label={t.close} onClick={dismiss}>
            <X />
          </IconButton>
        </span>
      </header>
      <PanelTabs value={tab} onValueChange={(next) => setTab(next as typeof tab)} className="min-h-0 flex-1">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-dp-line px-2">
          <PanelTabsList>
            <PanelTabsTrigger value="changes">{t.tabChanges}</PanelTabsTrigger>
            <PanelTabsTrigger value="files">{t.tabFiles}</PanelTabsTrigger>
          </PanelTabsList>
          {tab === "changes" && base && (
            <ToggleGroup
              type="single"
              spacing={1}
              aria-label={t.compare}
              value={sinceBase ? "since" : "uncommitted"}
              // One of the two always stays chosen.
              onValueChange={(next) => next && setSinceBase(next === "since")}
              className="ml-auto"
            >
              <PanelToggleItem value="uncommitted">{t.uncommitted}</PanelToggleItem>
              <PanelToggleItem value="since">{t.since(base)}</PanelToggleItem>
            </ToggleGroup>
          )}
        </div>
        <PanelTabsContent value="changes" className="flex-row">
          {base === undefined ? <EmptyState grace>{t.readingRepo}</EmptyState> : <ChangesTab key={`${cwd}:${compared}`} cwd={cwd} base={compared} refresh={refresh} />}
        </PanelTabsContent>
        <PanelTabsContent value="files" className="flex-row">
          {base === undefined ? <EmptyState grace>{t.readingRepo}</EmptyState> : <FilesTab key={cwd} cwd={cwd} refresh={refresh} />}
        </PanelTabsContent>
      </PanelTabs>
      <Remarks nodeId={nodeId} name={name} />
    </aside>
  );
}

function ChangesTab({ cwd, base, refresh }: { cwd: string; base: string | null; refresh: number }) {
  const t = useMessages(reviewMessages);
  const [files, setFiles] = useState<ChangedFile[] | null>(null);
  const [problem, setProblem] = useState<ReadProblem | null>(null);
  const [selected, setSelected] = useState<ChangedFile | null>(null);
  const [cut, setCut] = useState(false);

  useEffect(() => {
    let alive = true;
    reviewChanges(cwd, base).then(
      (changes) => {
        if (!alive) return;
        setCut(changes.truncated === true);
        setProblem(null);
        setFiles(changes.files);
        // A refresh stays on the file being read when it is still changed.
        setSelected((current) => changes.files.find((f) => f.path === current?.path) ?? changes.files[0] ?? null);
      },
      (failure: unknown) => alive && setProblem(readProblem(t.problem.changes, failure)),
    );
    return () => {
      alive = false;
    };
  }, [cwd, base, refresh]);

  if (problem) return <Problem problem={problem} cwd={cwd} />;
  if (!files) return <EmptyState grace>{t.readingChanges}</EmptyState>;
  if (files.length === 0) return <EmptyState>{base ? t.noChangesSince(base) : t.noChanges}</EmptyState>;
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <ul className="w-65 shrink-0 overflow-y-auto border-r border-dp-line py-1">
        {cut && <li className="px-3 py-1 text-xs text-dp-text-3">{t.listCut(files.length)}</li>}
        {files.map((file) => {
          const status = FILE_STATUS[file.status];
          const current = selected?.path === file.path;
          return (
            <li key={file.path}>
              {/* A row of the list, not a control: Button's centred box would be undone class by class. Its hint says what its signs and a cut path hide. */}
              <CutHint label={fileSummary(t, file)} always={file.oldPath !== null || file.added === null}>
                <button type="button" aria-current={current} onClick={() => setSelected(file)} className={cn(ROW, current && ROW_ON)}>
                  {/* On the accent's tint of the file being read, the letter and the counts lift to text-2: danger and text-3 fall under 4.5:1 there (P1-14). */}
                  <span aria-hidden className={cn("w-3 shrink-0 font-mono font-medium", current ? "text-dp-text-2" : status.tone)}>
                    {status.letter}
                  </span>
                  <span className="sr-only">{statusWords(t, file)}</span>
                  <PathTail path={file.path} />
                  {file.added === null ? (
                    <span className={cn("shrink-0", current ? "text-dp-text-2" : "text-dp-text-3")}>
                      <span aria-hidden>—</span>
                      <span className="sr-only">{t.binaryOrBig}</span>
                    </span>
                  ) : (
                    <span className="shrink-0 font-mono tabular-nums">
                      <span className={current ? "text-dp-text-2" : "text-dp-ok"}>+{file.added}</span>{" "}
                      <span className={current ? "text-dp-text-2" : "text-dp-danger"}>−{file.removed}</span>
                    </span>
                  )}
                </button>
              </CutHint>
            </li>
          );
        })}
      </ul>
      {selected ? <FileDiffView key={selected.path} cwd={cwd} file={selected} base={base} refresh={refresh} /> : <EmptyState>{t.pickFile}</EmptyState>}
    </div>
  );
}

function FileDiffView({ cwd, file, base, refresh }: { cwd: string; file: ChangedFile; base: string | null; refresh: number }) {
  const t = useMessages(reviewMessages);
  const [diff, setDiff] = useState<{ lines: DiffLine[]; binary: boolean } | null>(null);
  const [problem, setProblem] = useState<ReadProblem | null>(null);
  // The line the remark field is open on, by its content: a refresh that moves the line keeps the field on it (P2-48).
  const [commenting, setCommenting] = useState<DiffLine | null>(null);
  // The remark being typed, out of React's state: typing draws the field only, not the 4000 lines (P2-59).
  // It follows a click to another line instead of being lost.
  const draft = useRef("");
  const remarks = useReview((s) => s.remarks);
  const grid = useRef<HTMLDivElement>(null);
  const keysHint = useId();

  useEffect(() => {
    let alive = true;
    reviewFileDiff(cwd, file, base).then(
      (text) => {
        if (!alive) return;
        setProblem(null);
        const next = parseDiff(text);
        setDiff(next);
        // A line gone, or no longer told apart from others, closes its field: the words typed stay for the next one.
        setCommenting((line) => (line && openRow(next.lines.slice(0, MAX_LINES), line) >= 0 ? line : null));
      },
      (failure: unknown) => alive && setProblem(readProblem(t.problem.diff(file.path), failure)),
    );
    return () => {
      alive = false;
    };
  }, [cwd, file, base, refresh]);

  const shown = useMemo(() => diff?.lines.slice(0, MAX_LINES) ?? [], [diff]);
  const keys = useMemo(() => rowKeys(shown), [shown]);
  // One callback for every line: the memoised rows are not drawn again when the field opens or moves.
  const comment = useCallback((line: DiffLine) => setCommenting(line), []);

  // A refreshed diff keeps the grid but not always its lines: the tab stop stays on the line it was
  // on while that row still takes a remark, else it goes to the first; there is always exactly one.
  useEffect(() => {
    const root = grid.current;
    if (!root) return;
    const stops = [...root.querySelectorAll<HTMLElement>("[data-diff-cell]")];
    if (stops.length === 0) return;
    const kept = root.querySelector<HTMLElement>(`[data-diff-index="${root.dataset.stop}"] [data-diff-cell]`) ?? stops[0];
    for (const cell of stops) cell.tabIndex = cell === kept ? 0 : -1;
  }, [diff]);

  if (problem) return <Problem problem={problem} cwd={cwd} />;
  if (!diff) return <EmptyState grace>{t.readingDiff}</EmptyState>;
  if (diff.binary) return <EmptyState>{t.binaryNoDiff}</EmptyState>;
  if (diff.lines.length === 0) return <EmptyState>{t.noContentDiff}</EmptyState>;
  const placed = new Map<number, Remark[]>();
  for (const remark of remarks) {
    if (remark.file !== file.path || remark.line === undefined) continue;
    const row = remarkRow(shown, remark);
    placed.set(row, [...(placed.get(row) ?? []), remark]);
  }
  const fieldRow = commenting ? openRow(shown, commenting) : -1;
  const takesRemark = (line: DiffLine) => line.kind === "add" || line.kind === "ctx" || line.kind === "del";
  const firstStop = shown.findIndex(takesRemark);
  /** The line of row `i`, the grid's tab stop once the remark field it opened is closed. */
  const cellOf = (i: number) => grid.current?.querySelector<HTMLElement>(`[data-diff-index="${i}"] [data-diff-cell]`) ?? null;
  return (
    <>
      <span id={keysHint} className="sr-only">
        {t.diffKeys}
      </span>
      {/* One tab stop for the whole diff, moved by the arrows (WCAG 2.1.1): a row each, its line or the words on it. */}
      <div
        ref={grid}
        role="grid"
        aria-label={t.diffLabel(file.path)}
        aria-describedby={keysHint}
        onKeyDown={onGridKey}
        onFocus={(e) => e.target.hasAttribute("data-diff-cell") && rove(e.currentTarget, e.target)}
        className="min-w-0 flex-1 overflow-auto font-mono text-xs leading-normal"
      >
        {shown.map((line, i) => (
          <Fragment key={keys[i]}>
            <div role="row" data-diff-index={i}>
              <DiffRow cell line={line} tabbable={i === firstStop} onRemark={takesRemark(line) ? comment : undefined} />
            </div>
            {/* The user's own words on the diff: the one thing here in the accent's tint. */}
            {(placed.get(i) ?? []).map((remark, j) => (
              <div key={`remark-${j}`} role="row">
                <p role="gridcell" className="my-1 mr-3 ml-22 rounded-md bg-dp-accent-soft px-2 py-1 font-sans text-(length:--text-ui) leading-5 text-dp-text">
                  {remark.text}
                </p>
              </div>
            ))}
            {fieldRow === i && (
              <div role="row">
                <div role="gridcell">
                  <RemarkField
                    draft={draft}
                    onDone={(text) => {
                      // Kept or cancelled, the keyboard goes back to its line, not to the page.
                      const back = cellOf(i);
                      if (back) rove(grid.current!, back);
                      setCommenting(null);
                      draft.current = "";
                      if (!text) return;
                      const remark: Remark =
                        line.kind === "del"
                          ? { file: file.path, line: line.old, side: "old", lineText: line.text, text }
                          : { file: file.path, line: line.new, lineText: line.text, text };
                      reviewStore.getState().add(remark);
                    }}
                  />
                </div>
              </div>
            )}
          </Fragment>
        ))}
        {diff.lines.length > MAX_LINES && (
          <div role="row">
            <p role="gridcell" className="px-3 py-2 font-sans text-(length:--text-ui) leading-5 text-dp-text-2">
              {t.moreLines(diff.lines.length - MAX_LINES)}
            </p>
          </div>
        )}
      </div>
    </>
  );
}

/** How far Page Up and Page Down move in a diff. */
const PAGE = 20;

/**
 * Makes `cell` the grid's one tab stop and focuses it. Done on the DOM: the arrows move
 * through up to 4000 lines, and none of them is rendered again for it.
 */
function rove(grid: HTMLElement, cell: HTMLElement) {
  for (const other of grid.querySelectorAll<HTMLElement>('[data-diff-cell][tabindex="0"]')) if (other !== cell) other.tabIndex = -1;
  cell.tabIndex = 0;
  // Its row, for a refresh to find it again.
  const row = cell.closest<HTMLElement>("[data-diff-index]")?.dataset.diffIndex;
  if (row !== undefined) grid.dataset.stop = row;
  if (document.activeElement !== cell) cell.focus();
}

/** The diff's keys, on its lines only (the remark field keeps its own): the arrows, Home, End, the pages, and Enter. */
function onGridKey(e: ReactKeyboardEvent<HTMLDivElement>) {
  const cell = e.target as HTMLElement;
  if (!cell.hasAttribute("data-diff-cell")) return;
  if (e.key === "Enter") {
    e.preventDefault();
    cell.click();
    return;
  }
  const cells = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-diff-cell]")];
  const at = cells.indexOf(cell);
  const to = ({ ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: cells.length - 1, PageDown: at + PAGE, PageUp: at - PAGE } as Record<string, number>)[e.key];
  if (to === undefined) return;
  // The grid scrolls to the line it focuses: the container must not scroll a second time.
  e.preventDefault();
  rove(e.currentTarget, cells[Math.max(0, Math.min(to, cells.length - 1))]);
}

/** The field of a remark: its words are its own state, and kept in `draft` too, so that they follow it to another line. */
function RemarkField({ draft, onDone }: { draft: MutableRefObject<string>; onDone: (text: string) => void }) {
  const t = useMessages(reviewMessages);
  const [text, setText] = useState(draft.current);
  return (
    <div className="ml-22 flex items-center gap-2 py-1 pr-3 font-sans">
      <Input
        autoFocus
        aria-label={t.remarkLabel}
        placeholder={t.remarkPlaceholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          draft.current = e.target.value;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") onDone(text.trim());
          if (e.key === "Escape") onDone("");
        }}
        className={cn(FIELD, "flex-1")}
      />
    </div>
  );
}

function FilesTab({ cwd, refresh }: { cwd: string; refresh: number }) {
  const t = useMessages(reviewMessages);
  const [files, setFiles] = useState<string[] | null>(null);
  const [listCut, setListCut] = useState(false);
  const [problem, setProblem] = useState<ReadProblem | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    reviewFiles(cwd).then(
      (list) => {
        if (!alive) return;
        // A read that works clears the failure of the one before (P2-47).
        setProblem(null);
        setListCut(list.truncated === true);
        setFiles(list.files);
      },
      (failure: unknown) => alive && setProblem(readProblem(t.problem.files, failure)),
    );
    return () => {
      alive = false;
    };
  }, [cwd, refresh]);

  if (problem) return <Problem problem={problem} cwd={cwd} />;
  if (!files) return <EmptyState grace>{t.readingFiles}</EmptyState>;
  const wanted = filter.trim().toLowerCase();
  const matching = wanted ? files.filter((f) => f.toLowerCase().includes(wanted)) : files;
  const found = matching.slice(0, MAX_FILES);
  // The list is cut by Rust (very large repository) or here, for display.
  const cut = listCut || matching.length > MAX_FILES;
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex w-65 shrink-0 flex-col border-r border-dp-line">
        <div className="shrink-0 p-2">
          <Input aria-label={t.filterLabel} placeholder={t.filterPlaceholder(files.length)} value={filter} onChange={(e) => setFilter(e.target.value)} className={FIELD} />
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto pb-1">
          {cut && <li className="px-3 py-1 text-xs text-dp-text-3">{t.filesCut(found.length)}</li>}
          {found.map((file) => (
            <li key={file}>
              <CutHint label={file}>
                <button type="button" aria-current={selected === file} onClick={() => setSelected(file)} className={cn(ROW, selected === file && ROW_ON)}>
                  <PathTail path={file} />
                </button>
              </CutHint>
            </li>
          ))}
        </ul>
      </div>
      {selected ? <FileView key={selected} cwd={cwd} file={selected} refresh={refresh} /> : <EmptyState>{t.pickFile}</EmptyState>}
    </div>
  );
}

/** A file of the folder, read again on Refresh: an agent may have rewritten it since (P2-47). */
function FileView({ cwd, file, refresh }: { cwd: string; file: string; refresh: number }) {
  const t = useMessages(reviewMessages);
  const [content, setContent] = useState<FileText | null>(null);
  const [problem, setProblem] = useState<ReadProblem | null>(null);

  useEffect(() => {
    let alive = true;
    reviewReadFile(cwd, file).then(
      (read) => {
        if (!alive) return;
        setProblem(null);
        setContent(read);
      },
      (failure: unknown) => alive && setProblem(readProblem(t.problem.file(file), failure)),
    );
    return () => {
      alive = false;
    };
  }, [cwd, file, refresh]);

  if (problem) return <Problem problem={problem} cwd={cwd} />;
  if (!content) return <EmptyState grace>{t.readingFile}</EmptyState>;
  if (content.text === null) return <EmptyState>{t.binaryFile(content.size)}</EmptyState>;
  // A Windows line end shows no carriage return, as in a diff (parseDiff).
  const lines = content.text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return (
    <div className="min-w-0 flex-1 overflow-auto font-mono text-xs leading-normal">
      {lines.slice(0, MAX_LINES).map((line, i) => (
        <div key={i} className="flex">
          <span className="w-12 shrink-0 pr-2 text-right text-dp-text-3 tabular-nums select-none">{i + 1}</span>
          <span className="pr-3 whitespace-pre text-dp-text">{line}</span>
        </div>
      ))}
      {(content.truncated || lines.length > MAX_LINES) && <p className="px-3 py-2 font-sans text-(length:--text-ui) leading-5 text-dp-text-2">{t.longFile}</p>}
    </div>
  );
}

/** The remarks waiting to be sent, under the panel. */
function Remarks({ nodeId, name }: { nodeId: string; name: string }) {
  const t = useMessages(reviewMessages);
  const remarks = useReview((s) => s.remarks);
  if (remarks.length === 0) return null;
  const send = async () => {
    const { sent, skipped, waiting, starting } = await sendToAgents([nodeId], reviewMessage(remarks));
    if (sent > 0) {
      reviewStore.getState().clear();
      // The app's one toaster, bottom right (AppToaster): a toast never moves to another corner.
      toast.success(messages(reviewMessages).sent(name));
    } else if (waiting.length > 0) toast.warning(messages(reviewMessages).waiting(name), { description: messages(reviewMessages).waitingNext });
    else if (starting.length > 0) toast.warning(messages(reviewMessages).starting(name), { description: messages(reviewMessages).startingNext });
    else if (skipped.length > 0) toast.warning(messages(reviewMessages).stopped(name), { description: messages(reviewMessages).stoppedNext });
  };
  return (
    <footer className="flex max-h-[30%] shrink-0 flex-col gap-2 border-t border-dp-line px-3 py-2">
      <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto text-(length:--text-ui)">
        {remarks.map((remark, i) => (
          <li key={i} className="flex items-center gap-2 text-dp-text-2">
            <span className="shrink-0 font-mono text-dp-text-3 tabular-nums">
              {remark.file}
              {remark.line !== undefined ? `:${remark.line}` : ""}
            </span>
            <span className="min-w-0 flex-1 truncate text-dp-text">{remark.text}</span>
            <IconButton label={t.removeRemark} onClick={() => reviewStore.getState().remove(i)}>
              <X />
            </IconButton>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs text-dp-text-3 tabular-nums">{t.remarkCount(remarks.length)}</span>
        <Button variant="ghost" size="sm" className="ml-auto text-dp-text-2 hover:text-dp-text" onClick={() => reviewStore.getState().clear()}>
          {t.clear}
        </Button>
        <AccentButton size="sm" onClick={() => void send()}>
          {t.sendTo(name)}
        </AccentButton>
      </div>
    </footer>
  );
}
