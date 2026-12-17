// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { freeSeat, holdSeat } from "./active";
import { capHold, roleAtWork, startsAtGoAhead, withinCaps } from "./caps";
import { NEW_MISSION, type Member, type Mission, type PlanRole, type QueuedTask, type SubTask } from "./mission";

/**
 * A role's cap (docs/design/fleets.md, "Caps"): how many of its agents work at once, on top of Max active agents. What
 * the go-ahead starts, what the queue holds back, and what is said of who holds a role's seats.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

const JOURNEY: PlanRole = { name: "Journey", maxAtOnce: 2 };
const AUDITOR: PlanRole = { name: "Auditor" };
const sub = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, budgetMin: 10, agent: "nouveau", ...extra });
const queued = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do ${title}`, budgetMin: 10, ...extra });
const member = (name: string, task: string, extra: Partial<Member> = {}): Member => ({ nodeId: `n-${name}`, name, task, budgetMin: 10, linked: false, branch: `dummyplane/x-${name}`, worktree: `C:/w/${name}`, ...extra });
const mission = (extra: Partial<Mission> = {}): Mission => ({ ...NEW_MISSION, state: "en_cours", maxAgents: 4, ...extra });
const titles = (tasks: readonly { title: string }[]) => tasks.map((task) => task.title);

const held: string[] = [];
const hold = (title: string) => {
  holdSeat("chef", title);
  held.push(title);
};
afterEach(() => {
  for (const title of held.splice(0)) freeSeat("chef", title);
});

describe("what the go-ahead starts", () => {
  it("is each role up to its cap, the other tasks beside it: three journey tasks of cap 2 and one other, Max 4", () => {
    const plan = [sub("J1", { role: JOURNEY }), sub("J2", { role: JOURNEY }), sub("J3", { role: JOURNEY }), sub("Other")];
    expect(titles(startsAtGoAhead(plan, 4))).toEqual(["J1", "J2", "Other"]);
  });

  it("takes the next task of the plan's order when a capped one is passed over", () => {
    const plan = [sub("J1", { role: JOURNEY }), sub("J2", { role: JOURNEY }), sub("J3", { role: JOURNEY }), sub("Other")];
    // The held task takes no seat of Max: Other starts in its place.
    expect(titles(startsAtGoAhead(plan, 3))).toEqual(["J1", "J2", "Other"]);
  });

  it("honours Max active agents", () => {
    const plan = [sub("J1", { role: JOURNEY }), sub("J2", { role: JOURNEY }), sub("Other")];
    expect(titles(startsAtGoAhead(plan, 2))).toEqual(["J1", "J2"]);
    expect(titles(startsAtGoAhead(plan, 1))).toEqual(["J1"]);
    expect(startsAtGoAhead(plan, 0)).toEqual([]);
  });

  it("skips a task that waits for others, whatever its place, and counts it against nothing", () => {
    const plan = [sub("J1", { role: JOURNEY, waitsFor: ["Setup"] }), sub("J2", { role: JOURNEY }), sub("J3", { role: JOURNEY }), sub("J4", { role: JOURNEY }), sub("Setup")];
    expect(titles(startsAtGoAhead(plan, 4))).toEqual(["J2", "J3", "Setup"]);
  });

  it("counts a role's name whatever its case and spaces, and leaves a role with no cap to Max alone", () => {
    const plan = [
      sub("J1", { role: JOURNEY }),
      sub("J2", { role: { name: " journey ", maxAtOnce: 2 } }),
      sub("J3", { role: { name: "JOURNEY", maxAtOnce: 2 } }),
      sub("A1", { role: AUDITOR }),
      sub("A2", { role: AUDITOR }),
    ];
    expect(titles(startsAtGoAhead(plan, 5))).toEqual(["J1", "J2", "A1", "A2"]);
  });

  it("is the old rule for a plan whose tasks have no role: those that wait for nothing, up to Max, in order", () => {
    const plans: SubTask[][] = [
      [],
      [sub("A"), sub("B"), sub("C")],
      [sub("A", { waitsFor: ["C"] }), sub("B"), sub("C"), sub("D", { waitsFor: [] }), sub("E")],
      [sub("A", { agent: "Batman" }), sub("B", { waitsFor: ["A"] }), sub("C", { agent: "Hulk" })],
    ];
    for (const plan of plans) {
      for (const max of [1, 2, 3, 4, 6]) {
        expect(startsAtGoAhead(plan, max)).toEqual(plan.filter((task) => !task.waitsFor?.length).slice(0, max));
      }
    }
  });
});

describe("the agents of a role at work", () => {
  const fleet = () =>
    mission({
      plan: [sub("J1", { role: JOURNEY }), sub("J2", { role: JOURNEY }), sub("Other")],
      queue: [queued("J3", { role: JOURNEY }), queued("A1", { role: AUDITOR })],
      members: [member("Thor", "J1"), member("Odin", "Other")],
    });

  it("are the members on a task of the role, by name, whether the task is in the plan or took its role from the queue", () => {
    const m = fleet();
    expect(roleAtWork("chef", m, "Journey")).toEqual({ members: ["Thor"], coming: 0 });
    expect(roleAtWork("chef", m, "journey").members).toEqual(["Thor"]);
    expect(roleAtWork("chef", m, "Auditor")).toEqual({ members: [], coming: 0 });
    const queuedTask = { ...m, members: [...m.members, member("Hera", "J3")] };
    expect(roleAtWork("chef", queuedTask, "Journey").members).toEqual(["Thor", "Hera"]);
  });

  it("do not include a member that reported, or one handed over", () => {
    const m = fleet();
    const reported = { ...m, members: [member("Thor", "J1", { report: { summary: "ok", status: "termine", at: 1 } })] };
    expect(roleAtWork("chef", reported, "Journey").members).toEqual([]);
    const handed = { ...m, members: [member("Thor", "J1", { handedTo: "Hera" })] };
    expect(roleAtWork("chef", handed, "Journey").members).toEqual([]);
  });

  it("include the new agents on their way: a seat held under the task's title, and a reassign's under reassign:<title>", () => {
    hold("J3");
    hold("reassign:J2");
    hold("A1");
    expect(roleAtWork("chef", fleet(), "Journey")).toEqual({ members: ["Thor"], coming: 2 });
    expect(roleAtWork("chef", fleet(), "Auditor").coming).toBe(1);
    // Another fleet's seats are none of its business.
    expect(roleAtWork("other-fleet", fleet(), "Journey").coming).toBe(0);
  });
});

describe("what holds a task whose role is at its cap", () => {
  const fleet = (extra: Partial<Mission> = {}) =>
    mission({
      plan: [sub("J1", { role: JOURNEY }), sub("J2", { role: JOURNEY }), sub("Other")],
      queue: [queued("J3", { role: JOURNEY }), queued("A1", { role: AUDITOR }), queued("Plain")],
      members: [member("Thor", "J1"), member("Odin", "Other")],
      ...extra,
    });

  it("is the role, its cap, how many hold a seat and who, when it is reached", () => {
    const m = fleet({ members: [member("Thor", "J1"), member("Loki", "J2")] });
    expect(capHold("chef", m, { role: JOURNEY })).toEqual({ role: "Journey", kind: "role", cap: 2, held: 2, who: "Thor, Loki" });
  });

  it("names a new agent on its way last: 'Hera, a new agent on its way'", () => {
    hold("J3");
    const m = fleet({ members: [member("Hera", "J1")] });
    expect(capHold("chef", m, { role: JOURNEY })).toEqual({ role: "Journey", kind: "role", cap: 2, held: 2, who: "Hera, a new agent on its way" });
    hold("reassign:J2");
    expect(capHold("chef", m, { role: JOURNEY })).toMatchObject({ held: 3, who: "Hera, 2 new agents on their way" });
  });

  it("is none below the cap, for a role with no cap, and for a task with no role", () => {
    expect(capHold("chef", fleet(), { role: JOURNEY })).toBeNull();
    expect(capHold("chef", fleet(), { role: AUDITOR })).toBeNull();
    expect(capHold("chef", fleet(), {})).toBeNull();
  });

  it("counts the agents about to start before it: extra", () => {
    expect(capHold("chef", fleet(), { role: JOURNEY }, 0)).toBeNull();
    expect(capHold("chef", fleet(), { role: JOURNEY }, 1)).toEqual({ role: "Journey", kind: "role", cap: 2, held: 2, who: "Thor" });
    expect(capHold("chef", fleet(), { role: JOURNEY }, 2)).toEqual({ role: "Journey", kind: "role", cap: 2, held: 3, who: "Thor" });
  });
});

describe("the queue's tasks its roles' caps let start", () => {
  const fleet = (members: Member[]) => mission({ plan: [sub("J0", { role: JOURNEY }), sub("J00", { role: JOURNEY })], members });
  const waiting = [queued("J1", { role: JOURNEY }), queued("J2", { role: JOURNEY }), queued("J3", { role: JOURNEY }), queued("A1", { role: AUDITOR }), queued("Plain")];

  it("keeps a role's cap from the first of its tasks: the ones kept before count as started", () => {
    expect(titles(withinCaps("chef", fleet([]), waiting))).toEqual(["J1", "J2", "A1", "Plain"]);
  });

  it("counts the members at work on the role", () => {
    expect(titles(withinCaps("chef", fleet([member("Thor", "J0")]), waiting))).toEqual(["J1", "A1", "Plain"]);
    expect(titles(withinCaps("chef", fleet([member("Thor", "J0"), member("Loki", "J00")]), waiting))).toEqual(["A1", "Plain"]);
  });

  it("counts the seats held for agents on their way, a reassign's included", () => {
    hold("J9");
    const m = mission({ plan: [sub("J9", { role: JOURNEY }), sub("J8", { role: JOURNEY })], members: [] });
    expect(titles(withinCaps("chef", m, waiting))).toEqual(["J1", "A1", "Plain"]);
    hold("reassign:J8");
    expect(titles(withinCaps("chef", m, waiting))).toEqual(["A1", "Plain"]);
  });

  it("leaves in order every task of a role with no cap, and of no role", () => {
    const loose = [queued("A1", { role: AUDITOR }), queued("A2", { role: AUDITOR }), queued("P1"), queued("P2")];
    expect(withinCaps("chef", fleet([member("Thor", "J0"), member("Loki", "J00")]), loose)).toEqual(loose);
  });

  it("counts a role whatever the case of its name in two tasks", () => {
    const mixed = [queued("J1", { role: JOURNEY }), queued("J2", { role: { name: "JOURNEY", maxAtOnce: 2 } }), queued("J3", { role: { name: " journey", maxAtOnce: 2 } })];
    expect(titles(withinCaps("chef", mission(), mixed))).toEqual(["J1", "J2"]);
  });
});

const lanePlanned = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: "b", agent: "nouveau", budgetMin: 10, ...extra });
describe("the go-ahead and lanes", () => {
  it("starts each lane up to its width, a linked agent's own task always, and holds the rest for the lanes' agents", () => {
    const plan = [lanePlanned("A", { lane: "api" }), lanePlanned("B", { lane: "api" }), lanePlanned("C", { lane: "ui" }), lanePlanned("X", { lane: "Thor" }), lanePlanned("Y", { agent: "Thor", lane: "Thor" }), lanePlanned("D")];
    expect(startsAtGoAhead(plan, 8).map((task) => task.title)).toEqual(["A", "C", "Y", "D"]);
  });
});

