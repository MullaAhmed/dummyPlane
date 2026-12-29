/** What the interface calls for a project's worktrees. A new one is made with `worktreeMake` (`@/ipc/worktree`). */
import { ensureEngine } from "@/engine/engine";
import { shellStore } from "@/engine/roster";
import { isClosedNode } from "@/agents/closedNode";
import { call } from "@/ipc/invoke";
import { liveSlugs } from "@/mission/leftovers";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import type { BranchRef } from "./baseBranch";
import { knownFrom, type Known } from "./known";
import type { SetupCommand } from "./setupApproval";

export type Reason =
  | { kind: "inUse"; by: string[] }
  | { kind: "stranger"; marked: boolean }
  | { kind: "unsaved"; files: string[]; count: number }
  | { kind: "notInMain"; commits: number }
  | { kind: "unreadable"; what: string }
  | { kind: "lostCommits"; commits: number }
  | { kind: "linkedFrom"; link: string }
  | { kind: "mainBranch" | "detached" | "locked" | "underWay" | "submodules" | "holdsWorktree" | "changed" };

/** An ignored file or folder nothing rebuilds. */
export interface Ignored {
  /** Inside the worktree; a folder ends in `/`. */
  path: string;
  bytes: number;
  /** A folder too large to size whole: `bytes` or more. */
  atLeast: boolean;
  /** The same as in the project folder: it goes with the worktree. The others are kept aside. */
  copy: boolean;
}

export interface Offer {
  name: string;
  path: string;
  branch: string | null;
  head: string | null;
  /** False when nothing was ever committed on the branch: not to be called merged. */
  committed: boolean;
  /** What a build makes again (`node_modules/`, `target/`): it goes with the worktree. Sized by `worktreeRebuildable`. */
  rebuildable: string[];
  rebuildableCount: number;
  /** To show before a removal, each by name and size: the kept ones first. */
  ignored: Ignored[];
  ignoredCount: number;
  /** The list is cut: say so. Those it leaves out are kept aside too. */
  ignoredCut: boolean;
  /** Commits only its reflog holds that no kept commit has the change of: a removal keeps them under refs/dummyplane/kept/. */
  keptCommits: number;
  /** Empty: the worktree may be removed. */
  reasons: Reason[];
}

export interface Rebuildable {
  /** The largest first, 200 at most. */
  entries: { path: string; bytes: number; atLeast: boolean }[];
  count: number;
  /** Of all of them, listed or not. */
  bytes: number;
  /** The walk was cut in time: `bytes` or more. */
  atLeast: boolean;
}

export interface Offers {
  /** The branch "main has it" was asked of. */
  main: string | null;
  keptFolder: string;
  worktrees: Offer[];
}

export interface Removal {
  removed: string[];
  /** Left as they are, each with why. */
  kept: Offer[];
  moved: { worktree: string; folder: string; files: string[]; count: number }[];
  /** The refs that keep the commits only a removed worktree's reflog held, by worktree. */
  keptRefs: [string, string[]][];
}

export interface ProjectFile {
  setup: string[];
  baseBranch?: string;
  branchPrefix?: string;
}

export interface Ran {
  command: string;
  ok: boolean;
  output: string;
}

/** Every terminal and chat on the canvas, whatever it is doing: each holds its folder. */
function openNow() {
  return Object.entries(nodesStore.getState().nodes).flatMap(([node, record]) => {
    const folder = terminalOf(record)?.cwd;
    return folder && !isClosedNode(node) ? [{ node, who: nodeNameOf(record) || "a terminal", folder }] : [];
  });
}

/** Read at each question and again at the click. Without the engine's whole list the chats are unread, not none. */
export async function knownNow(project: string): Promise<Known> {
  const { shell } = shellStore.getState();
  // A change that was missed leaves a gap in the list: a chat may be in it.
  if (shell.sequence < 0 || shell.missed) return knownFrom(null, null, liveSlugs(project), openNow());
  const archived = await ensureEngine()
    .then((engine) => engine.call("orchestration.getArchivedShellSnapshot", {}))
    .then((snapshot) => {
      const threads = (snapshot as { threads?: unknown }).threads;
      return Array.isArray(threads) ? (threads as Record<string, unknown>[]) : null;
    })
    .catch(() => null);
  const projects = Object.entries(shellStore.getState().shell.projects ?? {}) as [string, { workspaceRoot?: unknown }][];
  const roots = Object.fromEntries(projects.flatMap(([id, p]) => (typeof p?.workspaceRoot === "string" ? [[id, p.workspaceRoot]] : [])));
  return knownFrom(Object.values(shellStore.getState().shell.records), archived, liveSlugs(project), openNow(), roots);
}

/** A worktree by what git's list alone says of it. */
export type Named = Pick<Offer, "name" | "path" | "branch">;

/** The worktrees `worktreeOffers` judges, at once: to show while they are judged, which takes seconds on a busy PC. */
export const worktreeNames = (project: string) => call<Named[]>("worktrees_names", { project });

/** `base`: the project's base branch setting, "" for its default one. Read only. */
export const worktreeOffers = async (project: string, base: string) => call<Offers>("worktrees_offers", { project, base: base || null, known: await knownNow(project) });

/** The person's click on `chosen`, offers as they were shown, and nothing else: no tool of an agent reaches it. */
export const worktreeRemove = async (project: string, base: string, chosen: Offer[]) =>
  call<Removal>("worktrees_remove", { project, base: base || null, known: await knownNow(project), chosen });

/** The room a removal of this worktree frees, read after the offers: it walks the folders, so it may take seconds. */
export const worktreeRebuildable = (project: string, worktree: string) => call<Rebuildable>("worktrees_rebuildable", { project, worktree });

/** The project's local branches, the default one marked. */
export const worktreeBranches = (project: string) => call<BranchRef[]>("worktrees_branches", { project });

export const worktreeProjectFile = (project: string) => call<ProjectFile>("worktrees_project_file", { project });
export const worktreeSetupCommands = (project: string) => call<SetupCommand[]>("worktrees_setup_commands", { project });
export const worktreeApproveSetup = (project: string, commands: readonly string[]) => call<void>("worktrees_approve_setup", { project, commands });
/** Runs the approved commands in `worktree`; refused while one is not approved as it is written. */
export const worktreeRunSetup = (project: string, worktree: string) => call<Ran[]>("worktrees_run_setup", { project, worktree });

/** The cleanup's rules (Settings › Worktrees): on by default, 3 days for a worktree, a day for build output. */
export interface CleanupRules {
  on: boolean;
  worktreeDays: number;
  /** Null: build output stays. */
  buildHours: number | null;
}

/** Who asked for a run. */
export type CleanupTrigger = "timer" | "lowDrive" | "button";

/** Why the cleanup keeps a worktree, beyond the reasons of the list. */
export type Hold = { kind: "notOurs" | "running" | "noTime" } | { kind: "keepsFiles"; files: string[]; count: number } | { kind: "looseCommits"; count: number };

/** What the cleanup will do with one worktree, and when (seconds since 1970). */
export interface CleanupPlan {
  name: string;
  path: string;
  branch: string | null;
  lastUsed: number | null;
  worktreeAt: number | null;
  buildAt: number | null;
  noBuild: boolean;
  holds: Hold[];
  mergedInto: string | null;
  reasons: Reason[];
}

/** One removal, as the app's log keeps it. */
export interface Gone {
  at: number;
  trigger: CleanupTrigger | "restart";
  project: string;
  name: string;
  path: string;
  branch: string | null;
  head: string | null;
  base: string | null;
  what: "worktree" | "build";
  folders: string[];
  bytes: number;
  /** False when nothing was ever committed on its branch. Missing in a record older than it: true. */
  committed?: boolean;
}

export interface Swept {
  ran: "skipped" | "looked" | "cleaned";
  why: string | null;
  firstLook: boolean;
  plans: CleanupPlan[];
  gone: Gone[];
  freed: number;
  stopped: [string, string][];
}

export interface WorktreeSize {
  bytes: number;
  /** Of it, the build output the cleanup takes by itself: what "Free" and the row promise. */
  build: number;
  /** Of it, build output that stays all the same: shown, never promised. */
  keptBuild: number;
  atLeast: boolean;
}

export interface SizedWorktree {
  name: string;
  path: string;
  branch: string | null;
  size: WorktreeSize;
}

export interface Space {
  worktrees: SizedWorktree[];
  /** Worktrees git lists outside the folder of worktrees: never touched. */
  elsewhere: SizedWorktree[];
  total: WorktreeSize;
  free: number | null;
  capacity: number | null;
  /** Under this much free space the drive is low. */
  lowDrive: number;
  gone: Gone[];
  firstSeen: number | null;
  lastRun: number | null;
  lastWords: string | null;
}

/** The app reads the rules itself (`worktrees.cleanup` in its settings): the page never hands them in. */
export const worktreeSweep = async (project: string, base: string, trigger: CleanupTrigger) =>
  call<Swept>("worktrees_sweep", { project, base: base || null, known: await knownNow(project), trigger });

export const worktreePlans = async (project: string, base: string) => call<CleanupPlan[]>("worktrees_plans", { project, base: base || null, known: await knownNow(project) });

/** One field of the rules to change: Rust makes it on the rules as they stand on disk. */
export type RuleChange = { field: "on"; value: boolean } | { field: "worktreeDays"; value: number } | { field: "buildHours"; value: number | null };

/** The rules as Rust reads them; an error when they cannot be read. */
export const worktreesCleanupRules = () => call<CleanupRules>("worktrees_cleanup_rules");

/** One change; refused when the saved rules cannot be read. Answers the rules as saved. */
export const worktreesCleanupChange = (change: RuleChange) => call<CleanupRules>("worktrees_cleanup_change", { change });

/** False while this build ships the cleanup off: no timer, no Clean up now, no button when the drive runs low. */
export const worktreesCleanupAvailable = () => call<boolean>("worktrees_cleanup_available");

/** The sizes walk the folders: an hour old at most unless `fresh`. */
export const worktreeSpace = (project: string, fresh = false) => call<Space>("worktrees_space", { project, fresh });

/** The removed worktree `name` again, on its branch, which the cleanup kept. */
export const worktreeBringBack = (project: string, name: string, branch: string) => call<string>("worktrees_bring_back", { project, name, branch });
