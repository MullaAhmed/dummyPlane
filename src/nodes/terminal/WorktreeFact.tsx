import { GitBranch } from "lucide-react";
import { useMessages } from "@/i18n";
import type { Worktree } from "@/ipc/git";
import { Hint } from "@/shell/buttons";
import { nodesMessages } from "../messages";
import { worktreeName } from "./worktree";

/** "⑂ auth-fix (dummyplane/auth)": the worktree's name and its branch; its whole folder in the hint. */
export function WorktreeFact({ worktree, className }: { worktree: Worktree; className?: string }) {
  const t = useMessages(nodesMessages).foot;
  return (
    // The folder has no space to break at: it breaks anywhere rather than run out of the hint.
    <Hint label={<span className="break-all">{t.worktreeHint(worktree.root, worktree.branch, worktree.linked)}</span>}>
      <span data-worktree className={className}>
        <GitBranch aria-hidden className="mr-1 inline size-3 align-[-2px] text-dp-text-3" />
        <span className="sr-only">{t.worktreeLabel} </span>
        {t.worktree(worktreeName(worktree), worktree.branch)}
      </span>
    </Hint>
  );
}
