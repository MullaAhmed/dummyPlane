import { beforeEach, describe, expect, it } from "vitest";
import { lastAccount, type Limits } from "./usage";
import { markLaunch, usageStore } from "./usageStore";

type Window = { used: number; resets: number };
const status = (fiveHour: Window, sevenDay?: Window) => ({
  session_id: "s1",
  rate_limits: {
    five_hour: { used_percentage: fiveHour.used, resets_at: fiveHour.resets },
    ...(sevenDay && { seven_day: { used_percentage: sevenDay.used, resets_at: sevenDay.resets } }),
  },
});
const apply = (nodeId: string, account: string, s: ReturnType<typeof status>, now: number) => usageStore.getState().apply({ nodeId, status: s, account }, now);
/** What one Claude folder's terminals say: all of them, unless `of` picks (`plans.ts` groups them by folder). */
const shown = (of: (nodeId: string) => boolean = () => true): Limits | null => {
  const s = usageStore.getState();
  const last = lastAccount(Object.entries(s.nodeAccounts).flatMap(([id, node]) => (of(id) ? [node] : [])));
  return last && (s.accountLimits[last.account] ?? null);
};
const used = (limits: Limits | null) => [limits?.fiveHour?.usedPercent, limits?.sevenDay?.usedPercent];

// The old account: later resets and a higher use than the new one's.
const OLD = status({ used: 80, resets: 2_000 }, { used: 60, resets: 9_000 });
const NEW = status({ used: 5, resets: 1_500 }, { used: 10, resets: 8_000 });

beforeEach(() => {
  usageStore.setState({ sessions: {}, accountLimits: {}, nodeAccounts: {}, launchedAt: {} });
});

describe("after /login to another account", () => {
  it("the meter shows the new account's limits, though they reset earlier and are lower", () => {
    apply("a", "old", OLD, 1);
    apply("a", "new", NEW, 2);
    expect(used(shown())).toEqual([5, 10]);
  });

  it("leaves out the old account's windows its process still reports, until its next answer", () => {
    apply("a", "old", OLD, 1);
    // Status lines drawn between the /login and the first answer: the new account's name, the old account's limits.
    apply("a", "new", OLD, 2);
    apply("a", "new", OLD, 3);
    expect(shown()).toBeNull();
    apply("a", "new", NEW, 4);
    expect(used(shown())).toEqual([5, 10]);
    // Once its windows changed, the new account's readings merge as one account's do.
    apply("a", "new", status({ used: 7, resets: 1_500 }, { used: 11, resets: 8_000 }), 5);
    expect(used(shown())).toEqual([7, 11]);
  });

  it("leaves out the old limits of another terminal on the same Claude folder, which switched with it", () => {
    apply("a", "old", OLD, 1);
    apply("b", "old", status({ used: 85, resets: 2_000 }, { used: 62, resets: 9_000 }), 2);
    apply("a", "new", NEW, 3);
    // b's process reloaded the new login but still holds the old account's limits.
    apply("b", "new", status({ used: 85, resets: 2_000 }, { used: 62, resets: 9_000 }), 4);
    expect(used(shown())).toEqual([5, 10]);
    apply("b", "new", status({ used: 6, resets: 1_500 }, { used: 10, resets: 8_000 }), 5);
    expect(used(shown())).toEqual([6, 10]);
  });

  it("lets the next answer replace one the old login gave that landed after the /login", () => {
    apply("a", "old", OLD, 1);
    apply("b", "old", status({ used: 85, resets: 2_000 }, { used: 62, resets: 9_000 }), 2);
    apply("a", "new", NEW, 3);
    // b's answer was on its way on the old login: new figures, filed under the new account, with a later reset.
    apply("b", "new", status({ used: 88, resets: 2_000 }, { used: 63, resets: 9_000 }), 4);
    expect(used(shown())).toEqual([88, 63]);
    apply("a", "new", status({ used: 6, resets: 1_500 }, { used: 11, resets: 8_000 }), 5);
    expect(used(shown())).toEqual([6, 11]);
    // b's status line drawn again holds nothing new.
    apply("b", "new", status({ used: 88, resets: 2_000 }, { used: 63, resets: 9_000 }), 6);
    expect(used(shown())).toEqual([6, 11]);
  });

  it("takes each window apart: one that changed counts while the other still repeats the old account's", () => {
    apply("a", "old", OLD, 1);
    apply("a", "new", status({ used: 5, resets: 1_500 }, { used: 60, resets: 9_000 }), 2);
    expect(used(shown())).toEqual([5, undefined]);
    apply("a", "new", NEW, 3);
    expect(used(shown())).toEqual([5, 10]);
  });

  it("gives the old account its own limits back when the agent logs in to it again", () => {
    apply("a", "old", OLD, 1);
    apply("a", "new", NEW, 2);
    apply("a", "old", NEW, 3);
    expect(shown()).toEqual(usageStore.getState().accountLimits.old);
    expect(used(shown())).toEqual([80, 60]);
    apply("a", "old", status({ used: 82, resets: 2_000 }, { used: 61, resets: 9_000 }), 4);
    expect(used(shown())).toEqual([82, 61]);
  });

  it("a relaunched Claude holds no limits of the account before", () => {
    apply("a", "old", OLD, 1);
    markLaunch("a", 2);
    apply("a", "new", OLD, 3);
    expect(used(shown())).toEqual([80, 60]);
  });
});

it("within one account, an older session's reading still never takes the meter back", () => {
  apply("a", "one", NEW, 1);
  apply("b", "one", status({ used: 2, resets: 1_000 }, { used: 4, resets: 7_000 }), 2);
  expect(used(shown())).toEqual([5, 10]);
});

it("readings that name no account are one account's, as before", () => {
  usageStore.getState().apply({ nodeId: "a", status: OLD }, 1);
  usageStore.getState().apply({ nodeId: "b", status: NEW }, 2);
  expect(used(shown())).toEqual([80, 60]);
});

it("with several Claude folders at work, each has the account its own terminals reported from last", () => {
  apply("work", "w", OLD, 1);
  apply("home", "h", NEW, 2);
  expect(used(shown((nodeId) => nodeId === "work"))).toEqual([80, 60]);
  expect(used(shown((nodeId) => nodeId === "home"))).toEqual([5, 10]);
  expect(shown(() => false)).toBeNull();
});

it("dates a window by when it last said something new, and a first report of a Claude it did not start as an old one", () => {
  const at = () => [shown()?.fiveHour?.at, shown()?.sevenDay?.at];
  // The window was loaded again while this Claude ran: what it holds may be hours old.
  apply("a", "one", NEW, 10);
  expect(at()).toEqual([0, 0]);
  // Drawn again, it says nothing new; an answer changes the session's window alone.
  apply("a", "one", NEW, 20);
  expect(at()).toEqual([0, 0]);
  apply("a", "one", status({ used: 9, resets: 1_500 }, { used: 10, resets: 8_000 }), 30);
  expect(at()).toEqual([30, 0]);
  // Started here, it gives no limits before its first answer.
  usageStore.setState({ sessions: {}, accountLimits: {}, nodeAccounts: {}, launchedAt: {} });
  markLaunch("b", 40);
  apply("b", "one", NEW, 50);
  expect(at()).toEqual([50, 50]);
});

it("remembers since when a terminal reports from another account than before", () => {
  apply("a", "old", OLD, 1);
  expect(usageStore.getState().nodeAccounts.a.since).toBe(0);
  apply("a", "new", NEW, 7);
  apply("a", "new", NEW, 9);
  expect(usageStore.getState().nodeAccounts.a.since).toBe(7);
});
