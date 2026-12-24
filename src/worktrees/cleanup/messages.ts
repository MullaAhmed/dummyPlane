import { defineMessages } from "@/i18n";
import { plural } from "@/lib/format";

const worktrees = (count: number) => plural(count, "worktree", "worktrees");

/** "2 h", "3 days": a span from seconds. */
export function span(seconds: number): string {
  const hours = Math.max(1, Math.round(seconds / 3600));
  if (hours < 24) return `${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

/** "in 5 h", "at the next run": a time to come, from now (seconds). */
export function inTime(at: number, now: number): string {
  return at <= now ? "at the next run" : `in ${span(at - now)}`;
}

/** "2 h ago", "yesterday", "5 days ago". */
export function ago(at: number, now: number): string {
  const seconds = Math.max(0, now - at);
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  const days = Math.round(seconds / 86_400);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** Settings › Worktrees, its cleanup. */
export const cleanupMessages = defineMessages({
  byItself: "Cleans up by itself",
  nothingByItself: "Nothing is removed by itself",
  group: "Cleanup",
  on: "Clean up by itself",
  onHint: "Only what is listed under Can be removed, and build output. Branches always stay",
  after: "Remove a worktree unused for",
  afterHint: "Merged, nothing uncommitted, nobody in it",
  buildAfter: "Remove build output at rest for",
  buildAfterHint: "A cargo target and node_modules their tools made, also in kept worktrees. Nothing else, never .env",
  days: (count: number) => (count === 1 ? "1 day" : `${count} days`),
  hours: (count: number | null) => (count === null ? "Never" : count < 24 ? `${count} hours` : count === 24 ? "1 day" : `${count / 24} days`),
  now: "Clean up now",
  cleaning: "Cleaning up…",
  lastRun: (when: string, words: string) => `Last run ${when} · ${words}`,
  neverRun: "Not run yet: the first run comes 3 minutes after the start",
  offRun: "Off · Clean up now still works",
  firstDay: (when: string) => `Looking only until ${when}: nothing is removed before`,
  unavailable: "Not available yet. The sizes below are read, nothing is removed by itself",
  rulesUnread: "Its settings could not be read, so nothing is removed by itself and nothing here can be changed",
  readAgain: "Read again",
  linksNote: "Links into a worktree are read in this project's own folders. A link from anywhere else cannot be seen",
  used: (size: string) => size,
  inWorktrees: (count: number) => `in ${worktrees(count)}`,
  buildShare: (size: string) => `${size} of it is build output`,
  drive: (free: string, capacity: string | null) => (capacity ? `${free} free of ${capacity}` : `${free} free`),
  legendWorktrees: "Worktrees",
  legendRest: "Everything else",
  low: {
    title: (free: string) => `The drive has ${free} left`,
    next: (mark: string) => `Under ${mark}, builds and agents can stop. This frees build output and worktrees that can be removed, nothing else`,
    free: (size: string) => `Free ${size} safely`,
    nothing: "Nothing can be freed safely now",
    unavailable: "Under it, builds and agents can stop. Remove what you no longer need below",
  },
  soon: {
    worktree: (unused: string, when: string) => `Unused ${unused} · removed ${when}`,
    build: (rest: string, size: string, when: string) => `At rest ${rest} · build output${size ? ` ${size}` : ""} goes ${when}`,
    noTime: "Not seen yet · its clock starts now",
    looseCommits: (count: number) =>
      `Stays: ${count === 1 ? "a commit left by an amend or a rebase is" : `${count} commits left by an amend or a rebase are`} only in its history. Remove it by hand to keep ${count === 1 ? "it" : "them"} under a ref and let it go`,
    running: "A program runs there",
    notOurs: "Not made by this dummyPlane: never touched",
    keepsFiles: (names: readonly string[], count: number) => `Holds ${names.join(", ")}${count > names.length ? ` and ${count - names.length} more` : ""}, which no build makes again`,
    inUse: "In use · build output stays",
    noBuild: "No build output",
  },
  groups: {
    removableHint: "Removed by itself once unused long enough",
    elsewhere: "Made elsewhere",
    elsewhereHint: "Not in the worktrees folder: never touched",
    gone: "Removed lately",
    goneHint: "Last 30 days",
  },
  noBranch: "No branch",
  gone: {
    worktree: (when: string, by: string, size: string) => `Removed ${when} ${by} · branch kept · freed ${size}`,
    build: (when: string, by: string, size: string) => `Build output removed ${when} ${by} · worktree kept · freed ${size}`,
    nothingCommitted: (when: string, by: string, size: string) => `Removed ${when} ${by} · nothing was ever committed on it · branch kept · freed ${size}`,
    by: { timer: "by itself", lowDrive: "when the drive ran low", button: "by Clean up now", restart: "after a restart" },
    back: "Bring back",
    backFailed: "Could not bring it back",
    backDone: (name: string) => `${name} is back`,
  },
  notice: {
    title: "Worktree cleanup is on",
    body: (worktrees: number, builds: number) =>
      [worktrees > 0 ? plural(worktrees, "worktree", "worktrees") : null, builds > 0 ? `the build output of ${plural(builds, "worktree", "worktrees")}` : null].filter(Boolean).join(" and ") +
      " would go from tomorrow. Settings › Worktrees shows which, and when",
  },
});
