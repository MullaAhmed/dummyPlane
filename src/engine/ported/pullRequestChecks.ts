/*
 * Copied from upstream v0.1.16, packages/client-runtime/src/pullRequestChecks.ts, with its imports changed.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/// <reference lib="es2023" />
// The engine's contract types, with only what is read here.
export interface PullRequestCheck {
  readonly name: string;
  readonly status: "pending" | "action-required" | "success" | "failure" | "skipped" | "neutral" | "cancelled";
  readonly description: string | null;
  readonly url: string | null;
  readonly required?: boolean;
  /** Not a check: it stands for ones the host could not list, so nothing waits on it or counts it as passing. */
  readonly placeholder?: boolean;
}
export interface PullRequestChecks {
  readonly observedAt?: number;
  readonly state: "open" | "closed" | "merged";
  readonly checks: ReadonlyArray<PullRequestCheck>;
  readonly workflowApprovalsRequired?: number;
}
export interface PullRequestDetail {
  readonly title: string;
  readonly state: "open" | "closed" | "merged";
  readonly checks: ReadonlyArray<PullRequestCheck>;
  readonly observedAt?: number;
  readonly workflowApprovalsRequired?: number;
}

export function resolvePullRequestDetailChecks(
  detail: PullRequestDetail | null,
  checks: PullRequestChecks | null,
  checksAreNewer: boolean,
): PullRequestDetail | null {
  if (detail === null || checks === null) return detail;
  const newer =
    detail.observedAt !== undefined && checks.observedAt !== undefined
      ? checks.observedAt >= detail.observedAt
      : checksAreNewer;
  if (!newer) return detail;
  // Older servers omit the count. Their check rows can still confirm that nothing needs approval.
  const workflowApprovalsRequired =
    checks.workflowApprovalsRequired ??
    (detail.workflowApprovalsRequired !== undefined &&
    !checks.checks.some((check) => check.status === "action-required")
      ? 0
      : detail.workflowApprovalsRequired);
  return {
    ...detail,
    state: detail.state === "merged" ? "merged" : checks.state,
    checks: checks.checks,
    ...(workflowApprovalsRequired === undefined ? {} : { workflowApprovalsRequired }),
  };
}

/** Checks still running are worth a tighter poll than a settled head. */
export function pullRequestChecksRefreshIntervalMs(
  checks: ReadonlyArray<PullRequestCheck>,
): number {
  return checks.length === 0 ||
    checks.some((check) => check.status === "pending" || check.status === "action-required")
    ? 45_000
    : 60_000;
}
