// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountsStore } from "@/accounts/store";
import { usageReadStore } from "@/engine/usageRead";
import { nodesStore } from "@/store/nodes";
import { codexUsageStore } from "./codexUsage";
import { engineUsageStore, forgetEngineUsage, type EngineReading } from "./engineUsage";
import { usePlanLimits } from "./planLimits";
import { accountOfHome, barPlans, claudePlans, usePlans, type FolderReading, type Plan } from "./plans";
import type { Limits } from "./usage";
import { usageStore } from "./usageStore";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 3_600_000;
const reading = (windows: Record<string, number>, checkedAt: number, more: Partial<EngineReading> = {}): EngineReading => ({
  instanceId: "claudeAgent",
  home: "",
  login: null,
  windows: Object.entries(windows).map(([id, usedPercent]) => ({ id, label: id, usedPercent, resetsAt: null })),
  checkedAt,
  trouble: null,
  ...more,
});
const limits = (five: [number, number] | null, week: [number, number] | null): Limits => ({
  ...(five ? { fiveHour: { usedPercent: five[0], resetsAt: null, at: five[1] } } : {}),
  ...(week ? { sevenDay: { usedPercent: week[0], resetsAt: null, at: week[1] } } : {}),
  models: [],
  at: 0,
});
const folder = (said: Limits | null, more: Partial<FolderReading> = {}): FolderReading => ({ account: "", login: "", limits: said, since: 0, ...more });
const own = (home: string) => home;
const used = (plan: Pick<Plan, "windows"> | undefined) => Object.fromEntries((plan?.windows ?? []).map((w) => [w.model ?? w.kind, w.limit.usedPercent]));

describe("claudePlans", () => {
  it("is known from the chats alone, with no terminal ever opened", () => {
    const [plan] = claudePlans([reading({ five_hour: 42, seven_day: 31, seven_day_fable: 18 }, 5)], [], own);
    expect(used(plan)).toEqual({ session: 42, week: 31, Fable: 18 });
    expect(plan.at).toBe(5);
  });

  it("has one figure for each window: the newest reading, whichever side gave it, even a lower one", () => {
    // The chats read the session last, a terminal the week.
    const [plan] = claudePlans([reading({ five_hour: 12, seven_day: 31 }, 20)], [folder(limits([40, 10], [33, 30]))], own);
    expect(used(plan)).toEqual({ session: 12, week: 33 });
    expect(plan.at).toBe(30);
  });

  it("puts a terminal's undated reading after any dated one", () => {
    expect(used(claudePlans([reading({ five_hour: 12 }, 1)], [folder(limits([90, 0], [50, 0]))], own)[0])).toEqual({ session: 12, week: 50 });
  });

  it("takes the newest of several chats of one account, each on a kit of its own", () => {
    const plans = claudePlans([reading({ five_hour: 42 }, 5, { instanceId: "dp-1" }), reading({ five_hour: 44 }, 9, { instanceId: "dp-2" }), reading({ five_hour: 43 }, 7)], [], own);
    expect(plans.map(used)).toEqual([{ session: 44 }]);
  });

  it("leaves out what the chats read before the folder was signed in to another account", () => {
    const after = folder(limits([4, 12], null), { login: "new", since: 10 });
    expect(used(claudePlans([reading({ five_hour: 80, seven_day: 60 }, 8)], [after], own)[0])).toEqual({ session: 4 });
    expect(used(claudePlans([reading({ five_hour: 5, seven_day: 6 }, 15)], [after], own)[0])).toEqual({ session: 5, week: 6 });
  });

  it("keeps two accounts apart, and joins two folders signed in to one", () => {
    const work = { home: "work", instanceId: "dp-1" };
    expect(claudePlans([reading({ five_hour: 1 }, 1, { login: "a:" }), reading({ five_hour: 2 }, 2, { ...work, login: "b:" })], [], own)).toHaveLength(2);
    expect(claudePlans([reading({ five_hour: 1 }, 1, { login: "a:" }), reading({ five_hour: 2 }, 2, { ...work, login: "a:" })], [], own).map(used)).toEqual([{ session: 2 }]);
    expect(claudePlans([], [folder(limits([1, 1], null), { login: "x" }), folder(limits([1, 1], null), { login: "x", account: "work" })], own)).toHaveLength(1);
    // An account nobody named is no one else's.
    expect(claudePlans([], [folder(limits([1, 1], null)), folder(limits([1, 1], null), { account: "work" })], own)).toHaveLength(2);
  });

  it("says why there is no window, and not of an account that has some", () => {
    expect(claudePlans([reading({}, 3, { trouble: "noPlan" })], [], own)).toMatchObject([{ windows: [], trouble: "noPlan" }]);
    expect(claudePlans([reading({}, 3, { trouble: "failed" })], [folder(limits([9, 1], null))], own)).toMatchObject([{ trouble: null }]);
    expect(claudePlans([], [folder(null)], own)).toEqual([]);
  });

  it("orders the windows: the session, the week, the models' own, the spending", () => {
    const [plan] = claudePlans([reading({ monthly_spend: 1, seven_day_opus: 2, seven_day: 3, seven_day_fable: 4, five_hour: 5, unheard_of: 6 }, 1)], [], own);
    expect(plan.windows.map((w) => w.key)).toEqual(["five_hour", "seven_day", "seven_day_fable", "seven_day_opus", "monthly_spend"]);
  });
});

it("names a Claude folder by its profile, whatever way its path is written", () => {
  const profiles = [{ id: "p1", configDir: "D:\\Claude\\Work\\" }];
  expect(accountOfHome("", profiles)).toBe("");
  expect(accountOfHome("D:/Claude/Work", profiles)).toBe("p1");
  expect(accountOfHome("D:/gone", profiles)).toBe("folder:D:/gone");
});

it("the title bar takes one Claude account, the one new agents start with, and Codex", () => {
  const plan = (id: string, more: Partial<Plan> = {}): Plan => ({ id, cli: "claude", name: null, active: false, windows: [{ key: "five_hour", kind: "session", limit: { usedPercent: 1, resetsAt: null } }], at: 0, trouble: null, ...more });
  const codex = plan("codex", { cli: "codex", active: true });
  expect(barPlans([plan("a", { at: 9 }), plan("b", { active: true }), codex]).map((p) => p.id)).toEqual(["b", "codex"]);
  // It has said nothing: the one read last stands for it.
  expect(barPlans([plan("a", { at: 1 }), plan("c", { at: 5 }), plan("b", { active: true, windows: [] })]).map((p) => p.id)).toEqual(["c"]);
  expect(barPlans([])).toEqual([]);
});

describe("usePlans", () => {
  let root: Root;
  let plans: Plan[];
  let week: number | undefined;
  function Probe() {
    plans = usePlans();
    week = usePlanLimits()?.sevenDay?.usedPercent;
    return null;
  }

  beforeEach(async () => {
    localStorage.clear();
    usageReadStore.setState({ answer: "allowed" });
    usageStore.setState({ sessions: {}, accountLimits: {}, nodeAccounts: {}, launchedAt: {} });
    codexUsageStore.setState({ plan: null, threads: {} });
    accountsStore.setState({ profiles: [], active: null });
    nodesStore.setState({ nodes: {} });
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe />));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    forgetEngineUsage();
  });

  it("shows nothing of the engine's until the person allowed it, and the terminals' all the same", async () => {
    await act(async () => {
      usageReadStore.setState({ answer: null });
      engineUsageStore.setState({ readings: [reading({ seven_day: 31 }, Date.now())] });
    });
    expect(plans).toEqual([]);
    await act(async () => usageStore.getState().apply({ nodeId: "t1", status: { session_id: "s", rate_limits: { seven_day: { used_percentage: 12, resets_at: null } } } }, Date.now() - HOUR));
    expect(week).toBe(12);
    await act(async () => usageReadStore.setState({ answer: "allowed" }));
    expect(week).toBe(31);
    await act(async () => usageReadStore.setState({ answer: "denied" }));
    expect(week).toBe(12);
  });

  it("names the accounts when there are several, the active one first", async () => {
    await act(async () => {
      accountsStore.setState({ profiles: [{ id: "p1", name: "Work", configDir: "D:/work" }] as never, active: "p1" });
      engineUsageStore.setState({ readings: [reading({ five_hour: 1 }, 1, { login: "a:" })] });
    });
    expect(plans.map((p) => p.name)).toEqual([null]);
    await act(async () => engineUsageStore.setState({ readings: [reading({ five_hour: 1 }, 1, { login: "a:" }), reading({ five_hour: 2 }, 1, { login: "b:", home: "D:\\work" })] }));
    expect(plans.map((p) => [p.name, p.active])).toEqual([["Work", true], ["Default", false]]);
  });

  it("has Codex's plan from its terminals alone", async () => {
    await act(async () =>
      codexUsageStore.getState().apply({ nodeId: "n", sessionId: "t", planType: "plus", primary: { usedPercent: 74, windowMinutes: 300, resetsAt: null }, secondary: { usedPercent: 22, windowMinutes: 10_080, resetsAt: null }, tokens: null, contextWindow: null }, 7),
    );
    expect(plans).toMatchObject([{ cli: "codex", at: 7, windows: [{ key: "300", minutes: 300 }, { key: "10080", minutes: 10_080 }] }]);
    // It is not Claude's week.
    expect(week).toBeUndefined();
  });
});
