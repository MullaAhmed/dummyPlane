import { GitBranch } from "lucide-react";
import { useMessages } from "@/i18n";
import type { Worktree } from "@/ipc/git";
import { nodesMessages } from "../messages";
import { worktreeName } from "./worktree";

/** "⑂ auth-fix (dummyplane/auth)": the worktree's name and its branch; its whole folder in the hint. */
export function WorktreeFact({ worktree, className }: { worktree: Worktree; className?: string }) {
  const t = useMessages(nodesMessages).foot;
  return (
    <span data-worktree className={className} title={t.worktreeHint(worktree.root, worktree.branch, worktree.linked)}>
      <GitBranch aria-hidden className="mr-1 inline size-3 align-[-2px] text-dp-text-3" />
      <span className="sr-only">{t.worktreeLabel} </span>
      {t.worktree(worktreeName(worktree), worktree.branch)}
    </span>
  );
}
