import { defineMessages, plural } from "@/i18n";

/** The texts of a chat's pull requests: the pane beside it, and the mark on its row in the chat list. */
export const pullsMessages = defineMessages({
  count: (n: number) => plural(n, "pull request", "pull requests"),
  list: "Pull requests of this chat",
  stack: (size: number) => `Stack of ${size}`,
  number: (n: number) => `#${n}`,
  states: { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed", unread: "Not read yet" },
  untitled: "Not read yet",
  /** On a chat's row in the list: said to a screen reader before the number. */
  pull: "Pull request",
  rowTitle: (n: number, state: string) => `Pull request #${n}, ${state.toLowerCase()}`,
  others: (n: number) => `+${n}`,
  intoBranch: (head: string, base: string) => `${head} → ${base}`,
  openOn: (host: string) => `Open on ${host}`,
  github: "GitHub",
  checks: "Checks",
  noChecks: "No checks",
  failing: (n: number) => `${n} failed`,
  running: (n: number) => `${n} running`,
  needApproval: (n: number) => `${n} ${n === 1 ? "needs" : "need"} approval`,
  passed: (n: number) => `${n} passed`,
  workflows: (n: number) => (n === 1 ? "1 workflow waits for approval" : `${n} workflows wait for approval`),
  words: {
    failure: "Failed",
    cancelled: "Cancelled",
    "action-required": "Needs approval",
    pending: "Running",
    success: "Passed",
    neutral: "Neutral",
    skipped: "Skipped",
  },
  /** For a check that only stands for ones the host could not list. */
  notListed: "Not listed",
  openCheck: (name: string) => `Open ${name}`,
  lineChecks: { passing: "Passing", failing: "Failing", pending: "Running" },
  reading: "Reading the pull request…",
  none: "No pull request yet",
  noneNext: "One appears here once this chat's branch has a pull request on its host",
  failed: "Could not read this pull request",
  notConnected: "Not connected to the engine",
  retry: "Try again",
});
