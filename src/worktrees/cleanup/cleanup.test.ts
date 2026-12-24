import { describe, expect, it, vi } from "vitest";
import type { CleanupPlan, Swept } from "../ipc";
import { ago, inTime, span } from "./messages";
import { DEFAULT_RULES, readRules } from "./rules";
import { firstLookWords } from "./runner";

vi.mock("../ipc", () => ({}));
vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

const plan = (name: string, more: Partial<CleanupPlan> = {}): CleanupPlan => ({
  name,
  path: `C:/p.worktrees/${name}`,
  branch: name,
  lastUsed: 0,
  worktreeAt: null,
  buildAt: null,
  noBuild: false,
  holds: [],
  mergedInto: null,
  reasons: [],
  ...more,
});
const swept = (plans: CleanupPlan[]): Swept => ({ ran: "looked", why: "the first day only looks", firstLook: true, plans, gone: [], freed: 0, stopped: [] });

describe("the cleanup's rules", () => {
  it("are on, 3 days and a day by default, and anything saved that is not a choice falls back to them", () => {
    expect(readRules(null)).toEqual(DEFAULT_RULES);
    expect(DEFAULT_RULES).toEqual({ on: true, worktreeDays: 3, buildHours: 24 });
    expect(readRules({ on: false, worktreeDays: 7, buildHours: null })).toEqual({ on: false, worktreeDays: 7, buildHours: null });
    expect(readRules({ on: "yes", worktreeDays: 0, buildHours: 5 } as never)).toEqual(DEFAULT_RULES);
  });
});

describe("the first look's notice", () => {
  it("says what would go from tomorrow, and nothing when nothing would", () => {
    expect(firstLookWords(swept([plan("a", { worktreeAt: 1 }), plan("b", { buildAt: 1 }), plan("c")]))).toBe(
      "1 worktree and the build output of 1 worktree would go from tomorrow. Settings › Worktrees shows which, and when",
    );
    expect(firstLookWords(swept([plan("c")]))).toBeNull();
  });
});

describe("times in words", () => {
  it("reads spans, times to come and times past", () => {
    expect(span(3600 * 5)).toBe("5 h");
    expect(span(86_400 * 3)).toBe("3 days");
    expect(inTime(100, 200)).toBe("at the next run");
    expect(inTime(200 + 7200, 200)).toBe("in 2 h");
    expect(ago(0, 600)).toBe("10 min ago");
    expect(ago(0, 86_400)).toBe("yesterday");
  });
});
