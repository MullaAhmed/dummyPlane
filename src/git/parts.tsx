/**
 * What a browser's Changes page presses: the branch menu, Push, and the question before a discard, as the git window has
 * them. `GitWindow.tsx` still holds its own copies: what changes here changes there.
 */
import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { repoBranches, type RepoState } from "@/ipc/repo";
import type { ChangedFile } from "@/ipc/review";
import { logError } from "@/lib/errorToast";
import { AccentButton, Hint, QuietButton } from "@/shell/buttons";
import { gitMessages } from "./messages";
import { gitProblem, type GitDoing, type GitProblem } from "./problems";

/** What failed, said in the window's words; git's whole answer goes to the log, its telling line under the title. */
export function failed(doing: GitDoing, error: unknown): GitProblem {
  const problem = gitProblem(doing, error);
  logError(problem.title, error);
  return problem;
}

/** A checkbox of the list: readable on the glass, and its hit area kept inside its own row. */
export const ROW_CHECK = "border-dp-text-3 after:-inset-1";

/** Some files in, some out: a dash, not the check of "all" (the primitive draws a check for both). */
export const MIXED =
  "data-[state=indeterminate]:border-dp-accent data-[state=indeterminate]:bg-dp-accent data-[state=indeterminate]:text-dp-on-accent [&[data-state=indeterminate]_svg]:hidden data-[state=indeterminate]:before:h-0.5 data-[state=indeterminate]:before:w-2 data-[state=indeterminate]:before:rounded-sm data-[state=indeterminate]:before:bg-current";

/**
 * The branch in the header, and the menu of the project's local branches it opens. A switch is git's
 * `switch` of an existing branch: when local changes would be overwritten, git refuses and says so there.
 */
export function BranchMenu({ path, branch, switchTo, onFailure }: { path: string; branch: string; switchTo: (name: string) => Promise<void>; onFailure: (failure: GitProblem | null) => void }) {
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

  const pick = (name: string) => {
    setSwitching(true);
    void switchTo(name).finally(() => setSwitching(false));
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
                onSelect={() => pick(name)}
                className="font-mono"
              >
                {name}
              </DropdownMenuItem>
            ))}
            {/* The current branch is always listed, greyed: "none" is the case where it is the only one. */}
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

export function DiscardDialog({ file, onCancel, onConfirm }: { file: ChangedFile | null; onCancel: () => void; onConfirm: (file: ChangedFile) => void }) {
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
