/**
 * The cleanup that runs by itself: 3 minutes after the start, then every hour, on every project with a folder, one at
 * a time. Rust decides what goes (`worktrees_sweep`); the first run on a project only looks, and one quiet notice says
 * what would go from the next day on. On battery it waits, unless the project's drive is under its low mark.
 */
import { toast } from "sonner";
import { createStore } from "zustand";
import { messages } from "@/i18n";
import { projectsStore } from "@/store/projects";
import { worktreesCleanupAvailable, worktreeSweep, type CleanupTrigger, type Swept } from "../ipc";
import { resolveSettings, worktreeSettingsStore } from "../projectSettings";
import { cleanupMessages } from "./messages";
import { cleanupRulesStore, loadCleanupRules } from "./rules";

export const FIRST_RUN_MS = 3 * 60_000;

/** Whether this build lets the cleanup run at all; null until it is asked. */
export const cleanupAvailableStore = createStore<{ available: boolean | null }>()(() => ({ available: null }));
export const EVERY_MS = 60 * 60_000;

/** Counts the runs that ended, by project: Settings reads again when it moves. */
export const cleanupRunsStore = createStore<{ runs: Readonly<Record<string, number>> }>()(() => ({ runs: {} }));

const ended = (project: string) =>
  cleanupRunsStore.setState((s) => ({ runs: { ...s.runs, [project]: (s.runs[project] ?? 0) + 1 } }));

/** What would go, in a line, for the notice of a first look; null when nothing would. */
export function firstLookWords(swept: Swept): string | null {
  const worktrees = swept.plans.filter((plan) => plan.worktreeAt !== null).length;
  const builds = swept.plans.filter((plan) => plan.worktreeAt === null && plan.buildAt !== null).length;
  if (worktrees + builds === 0) return null;
  return messages(cleanupMessages).notice.body(worktrees, builds);
}

/** One run on `project`, whoever asks. Errors are logged: a failed run removes nothing. */
export async function runCleanup(project: string, trigger: CleanupTrigger): Promise<Swept | null> {
  const base = resolveSettings(worktreeSettingsStore.getState().stored, project).settings.baseBranch;
  try {
    const swept = await worktreeSweep(project, base, trigger);
    if (swept.firstLook && trigger !== "button") {
      const words = firstLookWords(swept);
      const t = messages(cleanupMessages).notice;
      if (words) toast.info(t.title, { description: words });
    }
    return swept;
  } catch (error) {
    console.warn("worktree cleanup", project, error);
    return null;
  } finally {
    ended(project);
  }
}

/** The automatic run on every project. Rust tells a drive under its low mark (and then runs on battery too): no folder is walked here. */
async function runAll(): Promise<void> {
  // Rust reads the rules again at each run, and only looks when it cannot.
  if (cleanupRulesStore.getState().rules?.on === false) return;
  const folders = [...new Set(projectsStore.getState().projects.map((project) => project.path).filter(Boolean))];
  for (const project of folders) await runCleanup(project, "timer");
}

let installed = false;

/** Reads the rules, then starts the timer, once, unless this build ships the cleanup off (`worktrees_cleanup_available`). */
export async function installWorktreeCleanup(): Promise<void> {
  if (installed) return;
  installed = true;
  await loadCleanupRules();
  const available = await worktreesCleanupAvailable().catch(() => false);
  cleanupAvailableStore.setState({ available });
  if (!available) return;
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void runAll().finally(() => (running = false));
  };
  setTimeout(() => {
    tick();
    setInterval(tick, EVERY_MS);
  }, FIRST_RUN_MS);
}
