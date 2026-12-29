import { defineMessages } from "@/i18n";
import { plural } from "@/lib/format";
import type { SettingSource } from "../projectSettings";

const files = (count: number) => plural(count, "file", "files");
const worktrees = (count: number) => plural(count, "worktree", "worktrees");
const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** "340 B", "2 KB", "4.7 GB": room on a disk, 1 GB being 1024 MB as Windows counts. */
export function diskSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1023.5 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit > 2 && value < 99.5 ? value.toFixed(1) : Math.round(value)} ${UNITS[unit]}`;
}

const SOURCES: Record<SettingSource, string> = {
  project: "Set for this project",
  everywhere: "As for every project",
  file: "From the project's file",
  default: "",
};

/** Settings › Worktrees. */
export const worktreesMessages = defineMessages({
  reading: "Reading the worktrees…",
  readingLong: "Git is read in each worktree. This takes a moment on a large project",
  failed: "Could not read the worktrees",
  retry: "Try again",
  again: "Look again",
  looking: "Looking…",
  none: "No worktrees",
  noneHint: (folder: string) => `An agent that works in a folder of its own gets it in ${folder}`,
  noProject: "Open a project to see its worktrees",
  tabs: { list: "Worktrees", fresh: "New ones" },
  in: (folder: string) => `In ${folder}`,
  nothingByItself: "Nothing is removed by itself",
  groups: { removable: "Can be removed", kept: "Kept", judged: "Being checked" },
  /** Every row says the same thing first: what the chats are, unknown until the engine runs. */
  chatsUnread: "The chats are not read yet, so no worktree can be removed",
  chatsUnreadNext: "Open a chat to start the engine, then look again",
  allUnread: (what: string) => `No worktree can be checked: ${what}`,
  mainHasAll: (main: string) => `${main} has all of it`,
  theMainBranch: "The main branch",
  neverUsed: "Nothing was committed on it",
  noBranch: "No branch",
  waitsForChats: "Not checked yet",
  reason: {
    inUse: (by: readonly string[]) => `Used by ${by.join(", ")}`,
    stranger: (marked: boolean) => (marked ? "An agent this dummyPlane does not know made it, and may work there" : "Nothing says this dummyPlane made it"),
    unsaved: (count: number) => `${files(count)} not committed`,
    notInMain: (commits: number, main: string) => `${plural(commits, "commit", "commits")} that ${main} does not have`,
    mainBranch: "It holds the main branch",
    detached: "No branch is checked out in it",
    locked: "Locked with git",
    underWay: "A merge or a rebase is not finished there",
    submodules: "It has a submodule checked out, whose changes cannot be checked",
    holdsWorktree: "Another worktree is inside it",
    unreadable: (what: string) => `Cannot be checked: ${what}`,
    lostCommits: (commits: number) => `${plural(commits, "commit", "commits")} that no branch or tag has`,
    linkedFrom: (link: string) => `A link points into it from ${link.replace(/\\/g, "/")}`,
    changed: "It changed since you looked",
  },
  more: (count: number) => `and ${count} more`,
  pick: (name: string) => `Pick ${name}`,
  details: (name: string) => `What is in ${name}`,
  folder: "Folder",
  copyPath: "Copy the path",
  pathCopied: "Path copied",
  openFolder: "Open folder",
  openFailed: "Could not open the folder",
  copyFailed: "Could not copy the path",
  unsavedFiles: "Not committed",
  keptAside: "Kept aside",
  keptAsideIn: (folder: string) => `Moved to ${folder} first, as git ignores them and nothing makes them again`,
  copies: "The same as in your project folder",
  copiesHint: "They go with the worktree",
  cut: (count: number) => `${files(count)} more are not shown here. They are kept aside too`,
  rebuilt: "Can be made again",
  measuring: "measuring…",
  frees: (size: string, atLeast: boolean) => (atLeast ? `frees at least ${size}` : `frees up to ${size}`),
  size: (size: string, atLeast: boolean) => (atLeast ? `at least ${size}` : size),
  asideMark: (count: number) => `${files(count)} kept aside`,
  commitsMark: (count: number) => `${plural(count, "commit", "commits")} only its history holds, kept under refs/dummyplane/kept`,
  picked: (count: number) => `${count} picked`,
  clear: "Clear",
  remove: (count: number) => `Remove ${worktrees(count)}`,
  confirm: {
    title: (count: number) => `Remove ${worktrees(count)}?`,
    body: "Their folders are deleted, for good. Their branches are kept.",
    yes: (count: number) => `Remove ${worktrees(count)}`,
    nothingElse: "It holds nothing else that git does not have",
    cancel: "Cancel",
  },
  removing: (count: number) => `Removing ${worktrees(count)}…`,
  stopped: "The removal stopped",
  pickAll: "Pick all",
  warm: {
    button: "Copy build files",
    copyingNow: "Copying…",
    hint: "Copies the compiled dependencies, so the first build here is faster",
    elsewhere: "Not needed: cargo builds elsewhere here",
    present: "Its build files are there already",
    copying: (left: number) => `Copying, about ${left} s to go`,
    copied: "Copied",
    notCopied: (why: string) => `Not copied: ${why}. The first build compiles them itself`,
  },
  done: {
    removed: (count: number) => `Removed ${worktrees(count)}. The branches are kept`,
    none: "Nothing was removed",
    left: (count: number) => (count === 1 ? "1 worktree left as it is" : `${worktrees(count)} left as they are`),
    moved: (worktree: string, count: number) => `${files(count)} of ${worktree} kept in`,
    refs: (worktree: string, count: number) => `${count === 1 ? "A commit" : `${count} commits`} only ${worktree}'s history held, kept under`,
    bringBack: "To bring one back, run in your project folder:",
    close: "Close",
  },
  fresh: {
    group: "New worktrees",
    scope: "For",
    project: "This project",
    everywhere: "Every project",
    base: "Start from",
    baseHint: "The branch a new worktree is made from",
    automatic: "Automatic",
    automaticIs: (branch: string) => `Automatic (${branch})`,
    prefix: "Before the branch's name",
    prefixHint: (example: string) => `A new branch is then called ${example}`,
    source: SOURCES,
    reset: "Use every project's",
    setup: "Commands for a new worktree",
    setupHint: (file: string) => `Listed by the project in ${file}. Each runs only once you said yes to it`,
    setupNone: (file: string) => `None. A project lists them in ${file}`,
    approved: "Approved",
    asked: "Asks you first",
    setupFailed: "Could not read the project's file",
    branchesFailed: "Could not read the branches",
  },
});

export const PROJECT_FILE = ".dummyplane/worktrees.json";
