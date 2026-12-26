import { defineMessages, plural } from "@/i18n";
import { clip } from "@/agents/taskSummary";

/** The git window's texts. */
export const gitMessages = defineMessages(
  {
    open: (branch: string, changed: number) =>
      changed > 0 ? `Open the git window · ${branch} · ${plural(changed, "changed file", "changed files")}` : `Open the git window · ${branch}`,
    title: "Git",
    refresh: "Refresh",
    close: "Close",
    tabChanges: (count: number) => `Changes (${count})`,
    tabHistory: "History",
    reading: "Reading the repository…",
    ahead: (count: number) => `${count} to push`,
    behind: (count: number) => `${count} behind`,
    changes: {
      includeAll: "Include all",
      include: (path: string) => `Include ${path}`,
      discard: (path: string) => `Discard ${path}`,
      // Over the diff on the Code page.
      openFile: "Open file",
      discardOne: "Discard",
      clean: "Nothing to commit: the folder matches the last commit",
      messageLabel: "Commit message",
      messagePlaceholder: "Describe what this commit changes",
      commit: (count: number) => `Commit (${count})`,
      committing: "Committing…",
      /** Why Commit is greyed: what it still needs. */
      needFile: "Check at least one file",
      needMessage: "Write a message first",
      committed: (hash: string) => `Commit ${hash} created`,
      // What a screen reader hears on the list's one tab stop (P2-16).
      keys: "Up and Down move between the files, Enter shows the diff, Space includes or leaves out the file, Delete discards its changes",
      leftOut: "left out of the commit",
    },
    discard: {
      title: "Discard these changes?",
      changed: (path: string) => `${path} goes back to its last commit. This cannot be undone.`,
      added: (path: string) => `${path} will be removed from the index and deleted from the disk. This cannot be undone.`,
      deleted: (path: string) => `${path} will be deleted from the disk, without going through the Recycle Bin. This cannot be undone.`,
      cancel: "Cancel",
      confirm: "Discard this file",
    },
    history: {
      empty: "No commit yet",
      cut: (count: number) => (count === 1 ? "Only the latest commit is shown" : `Only the latest ${count} commits are shown`),
      /** A ref's tooltip: what kind of name it is, and whether HEAD is there. */
      ref: (kind: "branch" | "remote" | "tag" | "head", name: string, current: boolean) =>
        kind === "head" ? "Detached HEAD" : `${{ branch: "Branch", remote: "Remote branch", tag: "Tag" }[kind]} ${name}${current ? " · HEAD" : ""}`,
    },
    push: {
      label: "Push",
      count: (count: number, target: string) => `Push ${count} → ${target}`,
      to: (target: string) => `Push → ${target}`,
      pushing: "Pushing…",
      done: (target: string) => `Pushed to ${clip(target, 36)}`,
      upToDate: "Already up to date",
      noRemote: "This repository has no remote",
      manyRemotes: "Several remotes and no origin: push from a terminal",
      detached: "Detached HEAD: no branch to push",
      noCommit: "No commit to push",
      mirror: "This remote is a mirror: push from a terminal",
    },
    branch: {
      menu: "Switch branch",
      reading: "Reading the branches…",
      none: "No other local branch",
      current: "Current branch",
      switched: (branch: string) => `Switched to ${clip(branch, 36)}`,
    },
    /**
     * What failed, in the window's words, then what to do next: git's own line comes under them as a detail. The window
     * has no pull, fetch or init: those are done in a terminal, which "Open a terminal here" starts in the folder.
     */
    problem: {
      terminal: "Open a terminal here",
      /** A refused push's way on: the terminal that runs the pull and the push where the person sees them. */
      pullPush: "Pull and push again",
      pullPushTitle: "Pull and push",
      read: "Could not read the repository",
      readNext: "Refresh to read it again",
      diff: (path: string) => `Could not read the diff of ${path}`,
      history: "Could not read the history",
      notRepo: "This folder is not a git repository",
      notRepoNext: "Run git init in a terminal here, then refresh",
      locked: "Another git command is using this repository",
      lockedNext: "Wait for it to finish, then try again",
      push: (target: string) => `Could not push to ${target}`,
      pushNext: "Push from a terminal here to see what git asks for",
      rejected: (target: string) => `Push refused: ${target} has commits this branch does not have`,
      rejectedNext: "Pull them in, then push again",
      switch: (branch: string) => `Could not switch to ${branch}`,
      switchNext: "The branch did not change: refresh, then try again",
      overwritten: (branch: string) => `Could not switch to ${branch}: your uncommitted changes would be overwritten`,
      overwrittenNext: "Commit or discard them first, then switch",
      commit: "Could not commit",
      commitNext: "Your message and choices are kept: fix what git says, then commit again",
      identity: "Git does not know who you are",
      identityNext: "Set user.name and user.email with git config in a terminal",
      discard: (path: string) => `Could not discard ${path}`,
      discardNext: "Look at the file again, then discard it again",
      branches: "Could not list the branches",
      branchesNext: "Refresh, then open the menu again",
    },
  },
);
