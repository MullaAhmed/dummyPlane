import { describe, expect, it } from "vitest";
import { MAX_HANDOFFS, type LaneTask, type LaneTaskStatus } from "./lanes";
import { atHandOffLimit, common, inOrder, isLaneless, laneOfAgent, laneRows, plannedLanes } from "./laneRows";
import type { HandOffRecord, Member, Mission, QueuedTask, SubTask } from "./mission";

const done = { summary: "ok", status: "termine" as const, at: 1 };
const member = (name: string, task: string, extra: Partial<Member> = {}): Member => ({
  nodeId: name.toLowerCase(),
  name,
  task,
  budgetMin: 20,
  linked: false,
  branch: `dummyplane/x-${name.toLowerCase()}`,
  worktree: `C:/w/${name.toLowerCase()}`,
  sentAt: 0,
  ...extra,
});
const sub = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: "b", agent: "nouveau", budgetMin: 10, ...extra });
const queued = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: "b", budgetMin: 10, ...extra });
const mission = (extra: Partial<Mission>): Mission => ({ state: "en_cours", maxAgents: 4, members: [], ...extra });
const api = { lane: "api" };
const handOff = (from: string, to: string, at = 1): HandOffRecord => ({ from, to, why: "needs a page", at });
const names = (members: readonly Member[]) => members.map((m) => m.name);
const titles = (tasks: readonly { title: string }[]) => tasks.map((task) => task.title);
const row = (m: Mission, name: string) => laneRows(m).find((r) => r.lane.name === name)!;

describe("a lane's agents", () => {
  it("are those with a row, one that handed its own task on among them, apart from those that left", () => {
    const m = mission({
      plan: ["A", "B", "C", "D", "E"].map((title) => sub(title, api)),
      members: [
        member("Thor", "A", api),
        member("Loki", "B", { ...api, report: done, merged: true, cleanedUp: true }),
        member("Hela", "C", { ...api, abandoned: true }),
        member("Odin", "D", { ...api, handedTo: "Thor" }),
        member("Sif", "E", { ...api, abandoned: true, handedOff: { to: "ui", why: "w", at: 1 } }),
      ],
    });
    expect(names(row(m, "api").live)).toEqual(["Thor", "Sif"]);
    expect(names(row(m, "api").gone)).toEqual(["Loki", "Hela", "Odin"]);
  });

  it("keep one whose task went to another when there is no one-off lane: in the lane that task is in now", () => {
    const m = mission({
      plan: [sub("Login", api)],
      members: [member("Thor", "Login", api), member("Loki", "Patch", { lane: "ui" }), member("Odin", "Patch", { handedTo: "Loki" })],
    });
    expect(laneRows(m).map((r) => r.lane.name)).toEqual(["api", "ui"]);
    expect(names(row(m, "ui").gone)).toEqual(["Odin"]);
    // A task nobody holds any more: still in a lane, never dropped.
    const lost = mission({ plan: [sub("Login", api)], members: [member("Thor", "Login", api), member("Odin", "Old", { handedTo: "Thor" })] });
    expect(names(row(lost, "api").gone)).toEqual(["Odin"]);
  });

  it("are found by their task's role on a mission saved before an agent kept its lane", () => {
    const role = { name: "Journey engineer", maxAtOnce: 2 };
    const m = mission({ plan: [sub("Shoot", { role })], members: [member("Hulk", "Shoot")], queue: [queued("Shoot more", { role })] });
    expect(laneRows(m).map((r) => [r.lane.name, r.lane.kind])).toEqual([["Journey engineer", "role"]]);
    expect(names(row(m, "Journey engineer").live)).toEqual(["Hulk"]);
    expect(titles(row(m, "Journey engineer").queued)).toEqual(["Shoot more"]);
    expect(laneOfAgent(m, "hulk")).toBe("Journey engineer");
    expect(laneOfAgent(m, "Nobody")).toBeUndefined();
  });
});

describe("a lane's waiting tasks", () => {
  const queue = [queued("Q1", api), queued("Q2", { ...api, handoffs: [handOff("Loki", "api")] }), queued("Q3", api)];
  const shown = (members: Member[]) => titles(row(mission({ plan: [sub("Login", api)], members, queue }), "api").shown);

  it("show only the ones handed over while somebody is at work, and the next one too while nobody is", () => {
    const at = mission({ plan: [sub("Login", api)], members: [member("Thor", "Login", api)], queue });
    expect(row(at, "api").idle).toBe(false);
    expect(titles(row(at, "api").queued)).toEqual(["Q1", "Q2", "Q3"]);
    expect(shown([member("Thor", "Login", api)])).toEqual(["Q2"]);
    expect(shown([])).toEqual(["Q1", "Q2"]);
    expect(shown([member("Thor", "Login", { ...api, report: done, merged: true })])).toEqual(["Q1", "Q2"]);
    // A blocked agent is not at work.
    expect(shown([member("Thor", "Login", { ...api, report: { ...done, status: "bloque" } })])).toEqual(["Q1", "Q2"]);
  });
});

describe("what a lane's agents handed on", () => {
  const out = handOff("Thor", "ui");
  const inUi = queued("Login", { lane: "ui", handoffs: [out] });
  const handedOff = member("Thor", "Login", { ...api, abandoned: true, handedOff: { to: "ui", why: out.why, at: out.at } });

  it("is not listed while the agent's own row says it, then is, with the task's title", () => {
    expect(row(mission({ plan: [sub("Login", api)], members: [handedOff], queue: [inUi] }), "api").handedOn).toEqual([]);
    const after = mission({ plan: [sub("Login", api), sub("Logout", api)], members: [member("Thor", "Logout", api)], queue: [inUi] });
    expect(row(after, "api").handedOn).toEqual([{ title: "Login", handoff: out }]);
    expect(row(after, "ui").handedOn).toEqual([]);
  });

  it("lists a new task handed on at once, beside the agent's own, and once though the plan and the queue both hold it", () => {
    const m = mission({ plan: [sub("Login", api), sub("Form", { lane: "ui", handoffs: [out] })], members: [member("Thor", "Login", api)], queue: [queued("Form", { lane: "ui", handoffs: [out] })] });
    expect(row(m, "api").handedOn).toEqual([{ title: "Form", handoff: out }]);
  });

  it("never lists a hand-off into the lane itself, and none for the one-off tasks", () => {
    const own = queued("Form", { ...api, handoffs: [handOff("Thor", "api")] });
    expect(row(mission({ plan: [sub("Login", api)], members: [member("Thor", "Login", api)], queue: [own] }), "api").handedOn).toEqual([]);
    const solo = mission({ plan: [sub("Typo")], members: [member("Thor", "Typo")], queue: [inUi] });
    expect(row(solo, "").handedOn).toEqual([]);
  });

  it("reaches its limit at the most hand-offs a task takes", () => {
    const chain = Array.from({ length: MAX_HANDOFFS }, (_, i) => handOff("Thor", "ui", i));
    expect(atHandOffLimit(undefined)).toBe(false);
    expect(atHandOffLimit(chain.slice(1))).toBe(false);
    expect(atHandOffLimit(chain)).toBe(true);
  });
});

describe("a lane's tasks in order", () => {
  it("are what is in, then what is under way, then what is to come; one handed on is another lane's", () => {
    const statuses: LaneTaskStatus[] = ["waiting", "handed", "working", "blocked", "failed", "reported", "merged"];
    const tasks: LaneTask[] = statuses.map((status) => ({ title: status, status, handoffs: [] }));
    expect(titles(inOrder(tasks))).toEqual(["merged", "reported", "failed", "blocked", "working", "waiting"]);
  });
});

describe("the lanes of a plan", () => {
  it("hold the plan's tasks alone, in its order, the one-off ones last: neither the queue nor the team", () => {
    const m = mission({
      state: "plan",
      plan: [sub("Typo"), sub("A", api), sub("B", api)],
      queue: [queued("C", { lane: "ui" })],
      members: [member("Zed", "Z", { lane: "docs" })],
    });
    expect(plannedLanes(m).map(({ lane, tasks }) => [lane.name, titles(tasks)])).toEqual([
      ["api", ["A", "B"]],
      ["", ["Typo"]],
    ]);
  });

  it("say once what every task says the same, and nothing when they differ", () => {
    const budget = (task: { budget?: number }) => task.budget;
    expect(common([], budget)).toBeUndefined();
    expect(common([{ budget: 10 }, { budget: 10 }], budget)).toEqual({ value: 10 });
    expect(common([{ budget: 10 }, { budget: 20 }], budget)).toBeUndefined();
    expect(common([{}, {}], budget)).toEqual({ value: undefined });
  });

  it("are none on a mission of one-off tasks alone", () => {
    const lanes = (m: Mission) => laneRows(m).map((r) => r.lane);
    expect(isLaneless(lanes(mission({})))).toBe(true);
    expect(isLaneless(lanes(mission({ plan: [sub("Typo")], members: [member("Thor", "Typo")] })))).toBe(true);
    expect(isLaneless(lanes(mission({ plan: [sub("Typo"), sub("A", api)], members: [member("Thor", "Typo")], queue: [queued("A", api)] })))).toBe(false);
  });
});
