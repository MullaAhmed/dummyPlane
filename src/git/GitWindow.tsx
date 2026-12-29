import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { Check, ChevronDown, FileCode2, GitBranch, Undo2, X } from "lucide-react";
import { ICONS } from "@/commands/icons";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { SideColumn } from "@/components/SideColumn";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import { repoBranches, repoCommit, repoDiscard, repoPush, repoState, repoSwitch, type RepoState } from "@/ipc/repo";
import type { ChangedFile } from "@/ipc/review";
import { logError } from "@/lib/errorToast";
import { returnFocus, useOpener } from "@/lib/focusReturn";
import { cn } from "@/lib/utils";
import { FILE_STATUS, fileSummary, statusWords } from "@/review/DiffRow";
import { reviewMessages } from "@/review/messages";
import { CutHint, PathTail } from "@/review/PathTail";
import { useReview } from "@/review/reviewStore";
import { AccentButton, Hint, IconButton, QuietButton } from "@/shell/buttons";
import { GreyedHint } from "@/shell/GreyedHint";
import { LANE_BOTTOM, LANE_TOP } from "@/shell/layout";
import { useWorkWindowPlace } from "@/shell/lane";
import { useKeepToastsOff } from "@/shell/toastLift";
import { useActiveFolder } from "@/store/workspaceFolder";
import { GitDiff } from "./GitDiff";
import { enterGitWindow, gitWindowStore, useGitWindow } from "./gitWindowStore";
import { HistoryTab } from "./HistoryTab";
import { gitMessages } from "./messages";
import { gitProblem, type GitDoing, type GitProblem } from "./problems";
import { openTerminalIn, pullAndPushIn, useCanOpenTerminal } from "./terminal";

/** What failed, said in the window's words; git's whole answer goes to the log, its telling line under the title. */
function failed(doing: GitDoing, error: unknown): GitProblem {
  const problem = gitProblem(doing, error);
  logError(problem.title, error);
  return problem;
}

/** A checkbox of the list: readable on the glass, and its hit area kept inside its own row. */
const ROW_CHECK = "border-dp-text-3 after:-inset-1";

/** Some files in, some out: a dash, not the check of "all" (the primitive draws a check for both). */
const MIXED =
  "data-[state=indeterminate]:border-dp-accent data-[state=indeterminate]:bg-dp-accent data-[state=indeterminate]:text-dp-on-accent [&[data-state=indeterminate]_svg]:hidden data-[state=indeterminate]:before:h-0.5 data-[state=indeterminate]:before:w-2 data-[state=indeterminate]:before:rounded-sm data-[state=indeterminate]:before:bg-current";

/** The project's changes, commit, history and push, opened from the branch chip. */
export function GitWindow() {
  const path = useGitWindow((s) => s.path);
  // The window follows the active workspace's folder: it closes when another one comes up.
  const folder = useActiveFolder().folder;
  const reviewing = useReview((s) => s.nodeId);

  useEffect(() => {
    if (reviewing || folder !== gitWindowStore.getState().path) gitWindowStore.getState().close();
  }, [reviewing, folder]);

  return path ? <GitDrawer key={path} path={path} /> : null;
}

/**
 * A folder's repository, read, committed and pushed: what the git window and the Code page (src/studio) both show.
 * `root` holds the view, for the keyboard after a commit. While not `on` nothing is read; it is, each time it is on again.
 */
export function useRepository(path: string, root: RefObject<HTMLElement | null>, on = true) {
  const t = useMessages(gitMessages);
  const [repo, setRepo] = useState<RepoState | null>(null);
  const [error, setError] = useState<GitProblem | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [failure, setFailure] = useState<GitProblem | null>(null);
  const [pushing, setPushing] = useState(false);

  // An older answer arriving late must not overwrite a newer one.
  const reads = useRef(0);
  const read = useCallback(() => {
    const turn = ++reads.current;
    return repoState(path).then(
      (next) => {
        if (turn !== reads.current) return;
        setError(null);
        setRepo(next);
      },
      (thrown: unknown) => {
        if (turn === reads.current) setError(failed({ what: "read" }, thrown));
      },
    );
  }, [path]);

  useEffect(() => {
    if (on) void read();
  }, [read, on]);

  const again = () => {
    setRefresh((n) => n + 1);
    return read();
  };

  // A commit removed the button that had the keyboard: it goes on to Push when there is something to push, else
  // to the message, else (nothing left to commit) to the tab. Once the window is read again, so Push is as it stands.
  const afterCommit = useRef(false);
  const committed = () => {
    afterCommit.current = true;
    void again();
  };
  useEffect(() => {
    if (!repo || !afterCommit.current) return;
    afterCommit.current = false;
    const view = root.current;
    const next = view?.querySelector<HTMLElement>("[data-git-push]:not(:disabled)") ?? view?.querySelector<HTMLElement>("[data-git-message]") ?? view?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    next?.focus();
  }, [repo, root]);

  const push = async () => {
    const target = repo?.pushTo;
    if (!repo || !target) return;
    setPushing(true);
    setFailure(null);
    try {
      await repoPush(path, repo.branch, target, repo.head);
      toast.success(t.push.done(target));
    } catch (error) {
      setFailure(failed({ what: "push", target }, error));
    } finally {
      setPushing(false);
      await again();
    }
  };

  // An action's failure first; a read that failed while the repository is shown says so above it.
  return { repo, error, shown: failure ?? (repo ? error : null), failure, setFailure, refresh, again, committed, push, pushing };
}

function GitDrawer({ path }: { path: string }) {
  const t = useMessages(gitMessages);
  const [tab, setTab] = useState<"changes" | "history">("changes");
  // What opened it (the branch chip, or what had the keyboard before the palette or the shortcut): Escape and Close give the keyboard back to it.
  const opener = useOpener();
  const aside = useRef<HTMLElement>(null);
  // A work window: the toasts keep off it (shell/toastLift.ts).
  const asideRef = useKeepToastsOff(aside);
  const { repo, error, shown, failure, setFailure, refresh, again, committed, push, pushing } = useRepository(path, aside);
  const place = useWorkWindowPlace();
  const dismiss = useCallback(() => {
    returnFocus(opener, aside.current) || returnFocus(document.querySelector<HTMLElement>("[data-git-chip]"), aside.current);
    gitWindowStore.getState().close();
  }, [opener]);

  // Opened, it takes the keyboard once read: on the first changed file, else on its tab. Not when the user went elsewhere meanwhile.
  const entered = useRef(false);
  useEffect(() => {
    if (entered.current || (!repo && !error)) return;
    entered.current = true;
    const root = aside.current;
    const active = document.activeElement;
    if (active && active !== document.body && active !== opener && !root?.contains(active)) return;
    enterGitWindow(root);
  }, [repo, error, opener]);

  useEffect(() => {
    // An Escape a menu, a dialog or a field already used is theirs, as in the review panel.
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable === true;
      if (e.key === "Escape" && !e.defaultPrevented && !typing) dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dismiss]);

  return (
    <aside
      ref={asideRef}
      data-git-window
      // A work window: under the bars, above the command band, beside an occupied lane where it fits (shell/layout.ts).
      className="dp-glass-strong absolute z-20 flex flex-col overflow-hidden rounded-xl text-dp-text"
      style={{ top: LANE_TOP, bottom: LANE_BOTTOM, right: place.right, width: place.width }}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
        <GitBranch className="size-4 shrink-0 text-dp-text-2" />
        <span className="shrink-0 text-sm font-medium">{t.title}</span>
        {repo && <BranchMenu path={path} branch={repo.branch} onSwitched={again} onFailure={setFailure} />}
        {repo && <Distance repo={repo} />}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {/* After a refused push, Push is not the way on: the problem's "Pull and push again" is, and Push steps back to the outline. */}
          {repo && <PushButton repo={repo} pushing={pushing} quiet={failure?.pullFirst === true} onPush={() => void push()} />}
          <IconButton label={t.refresh} onClick={() => void again()}>
            <ICONS.refresh />
          </IconButton>
          <IconButton label={t.close} onClick={dismiss}>
            <X />
          </IconButton>
        </span>
      </header>
      <PanelTabs value={tab} onValueChange={(next) => setTab(next as typeof tab)} className="min-h-0 flex-1">
        <div className="flex h-9 shrink-0 items-center border-b border-dp-line px-3">
          <PanelTabsList bar={36}>
            <PanelTabsTrigger value="changes">
              <ChangesName count={repo?.files.length ?? 0} />
            </PanelTabsTrigger>
            <PanelTabsTrigger value="history">{t.tabHistory}</PanelTabsTrigger>
          </PanelTabsList>
        </div>
        {shown && <Problem problem={shown} place="band" path={path} />}
        {!repo ? (
          error ? <Problem problem={error} place="pane" path={path} /> : <EmptyState grace>{t.reading}</EmptyState>
        ) : (
          <>
            {/* Hidden, not unmounted: a look at the history keeps the message being written and the choices. */}
            <PanelTabsContent value="changes" forceMount className="data-[state=inactive]:hidden">
              <ChangesTab path={path} files={repo.files} stamps={repo.stamps} cut={repo.truncated} refresh={refresh} onChanged={() => void again()} onCommitted={committed} onFailure={setFailure} />
            </PanelTabsContent>
            <PanelTabsContent value="history">
              <HistoryTab path={path} refresh={refresh} />
            </PanelTabsContent>
          </>
        )}
      </PanelTabs>
    </aside>
  );
}

/** The changes' tab, here and on the Code page: how many there are, bare and quiet, as every count of the app. */
export function ChangesName({ count }: { count: number }) {
  const t = useMessages(gitMessages);
  return (
    <>
      {t.tabChanges} <span className="font-mono text-xs text-dp-text-2 tabular-nums">{count}</span>
    </>
  );
}

/** How far the branch is from what it pushes to. */
export function Distance({ repo }: { repo: RepoState }) {
  const t = useMessages(gitMessages);
  return (
    <>
      {repo.ahead > 0 && <span className="shrink-0 font-mono text-xs text-dp-text-2 tabular-nums">{t.ahead(repo.ahead)}</span>}
      {repo.behind > 0 && <span className="shrink-0 font-mono text-xs text-dp-wait tabular-nums">{t.behind(repo.behind)}</span>}
    </>
  );
}

/** A failure in the window: the title and the next step, the terminal when what is left is done there, git's line last. */
export function Problem({ problem, place, path }: { problem: GitProblem; place: "band" | "pane"; path: string }) {
  const t = useMessages(gitMessages).problem;
  const canOpen = useCanOpenTerminal();
  const close = () => gitWindowStore.getState().close();
  // A refused push has its fix: the pull, then the push, run where the person watches. It is the main way on; the plain terminal stays beside it.
  const actions =
    problem.terminal && canOpen
      ? [...(problem.pullFirst ? [{ label: t.pullPush, onClick: () => pullAndPushIn(path, close), primary: true }] : []), { label: t.terminal, onClick: () => openTerminalIn(path, close) }]
      : undefined;
  return <InlineProblem place={place} title={problem.title} next={problem.next} error={problem.line} action={actions} />;
}

/**
 * The branch in the header, and the menu of the project's local branches it opens. A switch is git's
 * `switch` of an existing branch: when local changes would be overwritten, git refuses and says so here.
 */
export function BranchMenu({ path, branch, onSwitched, onFailure }: { path: string; branch: string; onSwitched: () => Promise<void>; onFailure: (failure: GitProblem | null) => void }) {
  const t = useMessages(gitMessages).branch;
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState<string[] | null>(null);
  const [switching, setSwitching] = useState(false);

  // A list arriving after the menu was closed, or opened again, is not the one being asked for.
  const reads = useRef(0);
  const onOpenChange = (next: boolean) => {
    // One switch at a time: the menu stays shut until the branch shown is the one git is on.
    if (next && switching) return;
    const turn = ++reads.current;
    setOpen(next);
    if (!next) return;
    setNames(null);
    repoBranches(path).then(
      (listed) => {
        if (turn === reads.current) setNames(listed);
      },
      (error: unknown) => {
        if (turn !== reads.current) return;
        setOpen(false);
        onFailure(failed({ what: "branches" }, error));
      },
    );
  };

  const switchTo = async (name: string) => {
    setSwitching(true);
    onFailure(null);
    try {
      await repoSwitch(path, name);
      toast.success(t.switched(name));
    } catch (error) {
      onFailure(failed({ what: "switch", branch: name }, error));
    } finally {
      await onSwitched();
      setSwitching(false);
    }
  };

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <Hint label={<span className="font-mono break-all">{branch}</span>} side="bottom" expanded={open}>
        <DropdownMenuTrigger
          aria-label={t.menu}
          aria-busy={switching}
          className="flex min-w-0 items-center gap-1 rounded-sm font-mono text-xs text-dp-text-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none aria-busy:opacity-60"
        >
          <span className="min-w-0 truncate">{branch}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" className="max-h-72 min-w-48">
        {names === null ? (
          <p className="px-2 py-1.5 text-xs text-dp-text-3">{t.reading}</p>
        ) : (
          <>
            {names.map((name) => (
              <DropdownMenuItem
                key={name}
                disabled={name === branch}
                aria-current={name === branch ? "true" : undefined}
                title={name === branch ? t.current : undefined}
                onSelect={() => void switchTo(name)}
                // The branch it is on is marked, not greyed like one that cannot be had.
                className="font-mono data-disabled:opacity-100"
              >
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {name === branch && <Check aria-hidden className="size-4 shrink-0" />}
              </DropdownMenuItem>
            ))}
            {/* The current branch is always listed: "none" is the case where it is the only one. */}
            {names.every((name) => name === branch) && <p className="px-2 py-1.5 text-xs text-dp-text-3">{t.none}</p>}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Greyed, with why, when there is nothing to push or nowhere to. */
export function PushButton({ repo, pushing, quiet, onPush }: { repo: RepoState; pushing: boolean; quiet: boolean; onPush: () => void }) {
  const t = useMessages(gitMessages).push;
  const target = repo.pushTo;
  const ready = target !== null && (repo.ahead > 0 || repo.upstream === null);
  const label = !target ? t.label : repo.ahead > 0 ? t.count(repo.ahead, target) : repo.upstream === null ? t.to(target) : t.label;
  const why = repo.noPush ? t[repo.noPush] : ready ? undefined : t.upToDate;
  const button = (
    <AccentButton size="sm" variant={quiet ? "outline" : "default"} data-git-push disabled={!ready || pushing} onClick={onPush} className="max-w-64 truncate">
      {pushing ? t.pushing : label}
    </AccentButton>
  );
  if (!why) return button;
  // A disabled button takes no pointer and no focus: the span around it tells why, on hover and on Tab.
  return (
    <Hint label={why} side="bottom">
      <span tabIndex={0} className="rounded-md focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none">
        {button}
      </span>
    </Hint>
  );
}

/** The changed files, the commit and the diff of the one picked. */
export function ChangesTab(props: {
  path: string;
  files: ChangedFile[];
  stamps: Record<string, string>;
  cut: boolean;
  refresh: number;
  onChanged: () => void;
  /** A commit was made: the window reads again and hands the keyboard on. */
  onCommitted: () => void;
  onFailure: (failure: GitProblem | null) => void;
  /** On the Code page: its list is a column of that name, as wide as the person made it, and a head stands over the diff. */
  page?: {
    split: string;
    splitLabel: string;
    /** Opens a changed file in the editor; undefined for one that cannot be. */
    open: (file: ChangedFile) => (() => void) | undefined;
  };
}) {
  const { path, files, stamps, cut, refresh, onChanged, onCommitted, onFailure, page } = props;
  const t = useMessages(gitMessages).changes;
  const words = useMessages(reviewMessages);
  // What is left out, not what is in: a new file arrives checked.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [committing, setCommitting] = useState(false);
  const [asking, setAsking] = useState<ChangedFile | null>(null);
  // The list is one tab stop (P2-16): the row that has it, moved by the arrows.
  const [stop, setStop] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // The view it is in, for the keyboard once the list is gone.
  const view = useRef<Element | null>(null);
  const keysHint = useId();
  // After a discard, the row that takes the keyboard once the list is read again: the file's own when it is
  // still there (the discard failed), else the next one, else the one before.
  const afterDiscard = useRef<{ discarded: string; next: string | null } | null>(null);

  const chosen = files.filter((file) => !left.has(file.path));
  const selected = files.find((file) => file.path === selectedPath) ?? files[0] ?? null;
  const stopPath = files.some((file) => file.path === stop) ? stop : (selected?.path ?? null);

  const focusRow = (index: number) => {
    const row = list.current?.querySelectorAll<HTMLButtonElement>("button[data-git-row]")[index];
    if (!row) return;
    setStop(files[index].path);
    row.focus();
  };

  // A file gone from the list takes its question with it, or the dialog would come back with the file.
  useEffect(() => {
    setAsking((current) => (current && files.some((file) => file.path === current.path) ? current : null));
    const wanted = afterDiscard.current;
    if (!wanted) return;
    afterDiscard.current = null;
    const path = files.some((file) => file.path === wanted.discarded) ? wanted.discarded : wanted.next;
    const index = path === null ? -1 : files.findIndex((file) => file.path === path);
    // The discarded row is gone: its focus would fall to the page. An empty list leaves the tab's own name.
    if (index >= 0) focusRow(index);
    else view.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus();
  }, [files]);

  /** The list's keys, on a row: the arrows, Home and End move; Space includes; Delete asks to discard; Enter is the row's click. */
  const onRowKey = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const to = ({ ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: files.length - 1 } as Record<string, number>)[e.key];
    if (to !== undefined) {
      e.preventDefault();
      focusRow(Math.max(0, Math.min(to, files.length - 1)));
    } else if (e.key === " ") {
      // Not the button's own click, which would show the diff.
      e.preventDefault();
      toggle(files[index]);
    } else if (e.key === "Delete") {
      e.preventDefault();
      setAsking(files[index]);
    }
  };

  const toggle = (file: ChangedFile) =>
    setLeft((current) => {
      const next = new Set(current);
      if (!next.delete(file.path)) next.add(file.path);
      return next;
    });

  const commit = async () => {
    setCommitting(true);
    onFailure(null);
    try {
      const hash = await repoCommit(path, chosen, message.trim());
      toast.success(t.committed(hash));
      setMessage("");
      onCommitted();
    } catch (error) {
      onFailure(failed({ what: "commit" }, error));
    } finally {
      setCommitting(false);
    }
  };

  // The only way to `repoDiscard`: the dialog's button.
  const discard = async (file: ChangedFile) => {
    const at = files.findIndex((other) => other.path === file.path);
    view.current = list.current?.closest("[data-git-window], [data-code-workspace]") ?? null;
    afterDiscard.current = { discarded: file.path, next: files[at + 1]?.path ?? files[at - 1]?.path ?? null };
    setAsking(null);
    onFailure(null);
    await repoDiscard(path, file, stamps[file.path] ?? "").catch((error: unknown) => onFailure(failed({ what: "discard", path: file.path }, error)));
    onChanged();
  };

  if (files.length === 0) return <EmptyState>{t.clean}</EmptyState>;
  const side = (
    <>
        <label className={cn("flex shrink-0 items-center gap-2 border-b border-dp-line px-3 text-xs text-dp-text-2", page ? "h-10" : "h-8")}>
          <Checkbox
            aria-label={t.includeAll}
            checked={chosen.length === files.length ? true : chosen.length === 0 ? false : "indeterminate"}
            onCheckedChange={() => setLeft(chosen.length === 0 ? new Set() : new Set(files.map((file) => file.path)))}
            className={cn(ROW_CHECK, MIXED)}
          />
          {t.includeAll}
        </label>
        <span id={keysHint} className="sr-only">
          {t.keys}
        </span>
        <ul ref={list} className="min-h-0 flex-1 overflow-y-auto py-1">
          {cut && <li className="px-3 py-1 text-xs text-dp-text-3">{words.listCut(files.length)}</li>}
          {files.map((file, index) => {
            const status = FILE_STATUS[file.status];
            const current = selected?.path === file.path;
            // On the selection's tint, danger steps toward the ink to keep 4.5:1 (tokens.css): the − count, and a deleted file's D.
            const danger = current ? "text-dp-danger-on-soft" : "text-dp-danger";
            const tone = file.status === "deleted" ? danger : status.tone;
            return (
              <li
                key={file.path}
                data-git-file={file.path}
                className={cn(
                  "group flex h-7 items-center gap-2 px-3 text-(length:--text-ui) text-dp-text-2 hover:bg-dp-hover",
                  current && "bg-dp-accent-soft text-dp-text hover:bg-dp-accent-soft dp-on-soft",
                )}
              >
                {/* The box and the discard stay for the pointer; the keyboard reaches both from the row (Space, Delete). */}
                <Checkbox tabIndex={-1} aria-label={t.include(file.path)} checked={!left.has(file.path)} onCheckedChange={() => toggle(file)} className={ROW_CHECK} />
                {/* A row of the list, not a control: the row itself carries hover and selection. Its hint says what its signs and a cut path hide. */}
                <CutHint label={fileSummary(words, file)} always={file.oldPath !== null || file.added === null}>
                  <button
                    type="button"
                    data-git-row
                    tabIndex={file.path === stopPath ? 0 : -1}
                    aria-current={current}
                    aria-describedby={keysHint}
                    onClick={() => setSelectedPath(file.path)}
                    onFocus={() => setStop(file.path)}
                    onKeyDown={(e) => onRowKey(e, index)}
                    onKeyUp={(e) => e.key === " " && e.preventDefault()}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
                  >
                    <span aria-hidden className={cn("w-3 shrink-0 font-mono font-medium", tone)}>
                      {status.letter}
                    </span>
                    <span className="sr-only">{statusWords(words, file)}</span>
                    <PathTail path={file.path} />
                    {left.has(file.path) && <span className="sr-only">{t.leftOut}</span>}
                    {file.added === null ? (
                      <span className="shrink-0 text-dp-text-3">
                        <span aria-hidden>—</span>
                        <span className="sr-only">{words.binaryOrBig}</span>
                      </span>
                    ) : (
                      <span className="shrink-0 font-mono tabular-nums">
                        <span className="text-dp-ok">+{file.added}</span> <span className={danger}>−{file.removed}</span>
                      </span>
                    )}
                  </button>
                </CutHint>
                {/* On the page the head over the diff has it, and the row keeps its width for the path. */}
                {!page && (
                  <IconButton tabIndex={-1} label={t.discard(file.path)} onClick={() => setAsking(file)}>
                    <Undo2 />
                  </IconButton>
                )}
              </li>
            );
          })}
        </ul>
        <div className="grid shrink-0 gap-2 border-t border-dp-line p-2">
          <Textarea
            aria-label={t.messageLabel}
            data-git-message
            placeholder={t.messagePlaceholder}
            value={message}
            rows={3}
            onChange={(e) => setMessage(e.target.value)}
            className="min-h-0 resize-none rounded-md px-2 py-1.5 text-xs field-sizing-fixed md:text-xs"
          />
          {/* Greyed, it says what it lacks: the files first, then the message. */}
          <GreyedHint label={committing ? null : chosen.length === 0 ? t.needFile : !message.trim() ? t.needMessage : null} side="top" className="cursor-not-allowed [&>button]:w-full">
            <AccentButton disabled={committing || chosen.length === 0 || !message.trim()} onClick={() => void commit()} className="w-full">
              {committing ? t.committing : t.commit(chosen.length)}
            </AccentButton>
          </GreyedHint>
        </div>
    </>
  );
  const diff = selected && <GitDiff key={selected.path} path={path} file={selected} refresh={refresh} />;
  const open = selected ? page?.open(selected) : undefined;
  return (
    <div className="flex min-h-0 flex-1">
      {page ? (
        <SideColumn splitKey={page.split} label={page.splitLabel}>
          {side}
        </SideColumn>
      ) : (
        <div className="flex w-80 shrink-0 flex-col border-r border-dp-line">{side}</div>
      )}
      {page && selected ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <div data-diff-head className="flex h-10 shrink-0 items-center gap-1 border-b border-dp-line pr-2 pl-3 text-xs text-dp-text-2">
            <span className="flex min-w-0 flex-1 font-mono">
              <PathTail path={selected.path} />
            </span>
            <Button variant="ghost" size="sm" disabled={!open} onClick={open} className="text-dp-text-2">
              <FileCode2 />
              {t.openFile}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAsking(selected)} className="text-dp-text-2">
              <Undo2 />
              {t.discardOne}
            </Button>
          </div>
          {diff}
        </div>
      ) : (
        diff
      )}
      <DiscardDialog file={asking} onCancel={() => setAsking(null)} onConfirm={(file) => void discard(file)} />
    </div>
  );
}

function DiscardDialog({ file, onCancel, onConfirm }: { file: ChangedFile | null; onCancel: () => void; onConfirm: (file: ChangedFile) => void }) {
  const t = useMessages(gitMessages).discard;
  const description = !file ? "" : file.status === "untracked" ? t.deleted(file.path) : file.status === "added" ? t.added(file.path) : t.changed(file.path);
  return (
    <Dialog open={file !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription className="break-words">{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <QuietButton onClick={onCancel}>{t.cancel}</QuietButton>
          <Button variant="destructive" size="lg" onClick={() => file && onConfirm(file)}>
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
