import { describe, expect, it } from "vitest";
import type { PullRequestCheck } from "../ported/pullRequestChecks";
import { checksSummary } from "./pulls";

const check = (name: string, status: PullRequestCheck["status"], extra: Partial<PullRequestCheck> = {}): PullRequestCheck => ({ name, status, url: null, description: null, ...extra });
const names = (checks: PullRequestCheck[]) => checks.map((one) => one.name);

describe("a pull request's checks", () => {
  it("fail when any failed, else wait while any runs or needs a yes, else pass", () => {
    const summary = checksSummary([check("build", "success"), check("lint", "failure"), check("e2e", "cancelled"), check("unit", "pending"), check("docs", "skipped")]);
    expect([summary.state, names(summary.failing), names(summary.pending), names(summary.passed)]).toEqual(["failing", ["lint", "e2e"], ["unit"], ["build"]]);
    expect(checksSummary([check("build", "success"), check("unit", "pending")]).state).toBe("pending");
    expect(checksSummary([check("build", "success"), check("deploy", "action-required")]).state).toBe("pending");
    expect(checksSummary([check("build", "success"), check("docs", "neutral")]).state).toBe("passing");
  });

  it("do not count a stand-in for checks the host could not list", () => {
    expect(checksSummary([check("workflows", "pending", { placeholder: true })]).state).toBeNull();
    expect(checksSummary([check("workflows", "action-required", { placeholder: true })]).state).toBe("pending");
    expect(checksSummary([]).state).toBeNull();
  });
});
