import { describe, expect, it } from "vitest";
import { laneNames, laneOf, laneReady, lanesOf, takesTask } from "./lanes";
import { proposedPlan, proposedTasks, readMission, type Member, type Mission, type QueuedTask, type SubTask } from "./mission";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";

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

describe("the lane of a task", () => {
  it("is its role on a typed fleet, with the role's cap as its width", () => {
    expect(laneOf({ role: { name: "Auditor", maxAtOnce: 2 } })).toEqual({ name: "Auditor", kind: "role", width: 2 });
    expect(laneOf({ role: { name: "Summariser" } })).toEqual({ name: "Summariser", kind: "role" });
  });

  it("is the lane named on Generic, one agent wide, else none (solo): never the agent a plan entry names", () => {
    expect(laneOf({ lane: "api" })).toEqual({ name: "api", kind: "named", width: 1 });
    // The queue writes its new agent's name on the plan entry it makes: a solo task stays solo.
    expect(laneOf({ agent: "Hera" } as never)).toBeUndefined();
    expect(laneOf({})).toBeUndefined();
  });

  it("is a linked agent's name for its task on Generic, as the plan writes it, and none on a typed fleet", () => {
    const args = { nom: "Auth", tache: "t", sous_taches: [{ titre: "Login", consigne: "b", agent: "Thor", budget_min: 10 }] };
    const plan = proposedPlan(args, mission({ state: "redaction" }), ["Thor"]);
    expect(typeof plan !== "string" && plan.plan[0]).toMatchObject({ agent: "Thor", lane: "Thor" });
    const typed = proposedPlan(args, mission({ state: "redaction" }), ["Thor"], [], [], undefined, undefined, true);
    expect(typeof typed !== "string" && typed.plan[0].lane).toBeUndefined();
  });
});

describe("a lane's free agent", () => {
  const plan = [sub("Login", { lane: "api" }), sub("Logout", { lane: "api" })];

  it("is one whose task is done and merged, or that handed its own on; never one at work, blocked, fixing a conflict or closed", () => {
    const m = mission({ plan });
    expect(laneReady(m, member("Thor", "Login", { lane: "api", report: done, merged: true }))).toBe(true);
    expect(laneReady(m, member("Thor", "Login", { lane: "api", report: done }))).toBe(false);
    expect(laneReady(m, member("Thor", "Login", { lane: "api" }))).toBe(false);
    expect(laneReady(m, member("Thor", "Login", { lane: "api", report: { ...done, status: "bloque" } }))).toBe(false);
    expect(laneReady(m, member("Thor", "Login", { lane: "api", report: done, merged: true, conflictAt: 1 }))).toBe(false);
    expect(laneReady(m, member("Thor", "Login", { lane: "api", report: done, merged: true, cleanedUp: true }))).toBe(false);
    expect(laneReady(m, member("Thor", "Login", { report: done, merged: true }))).toBe(false);
    expect(laneReady(m, member("Thor", "Login", { lane: "api", abandoned: true, handedOff: { to: "ui", why: "w", at: 1 } }))).toBe(true);
    expect(laneReady(m, member("Thor", "Login", { lane: "api", abandoned: true }))).toBe(false);
  });

  it("takes its lane's tasks only, of its own kit, and with the router on none above the level it was started on", () => {
    const m = mission({ plan });
    const thor = member("Thor", "Login", { lane: "api", level: "moyen", report: done, merged: true });
    expect(takesTask(m, thor, queued("Logout", { lane: "api" }), undefined, true)).toBe(true);
    expect(takesTask(m, thor, queued("Logout", { lane: "Api" }), undefined, true)).toBe(true);
    expect(takesTask(m, thor, queued("Page", { lane: "ui" }), undefined, true)).toBe(false);
    expect(takesTask(m, thor, queued("Logout", { lane: "api", level: "eleve" }), undefined, true)).toBe(false);
    expect(takesTask(m, thor, queued("Logout", { lane: "api", level: "eleve" }), undefined, false)).toBe(true);
    expect(takesTask(m, thor, queued("Logout", { lane: "api", level: "faible" }), undefined, true)).toBe(true);
    expect(takesTask(m, thor, queued("Logout", { lane: "api", preset: { id: "p1", name: "Tester" } }), undefined, true)).toBe(false);
    expect(takesTask(m, thor, queued("Logout", { lane: "api", preset: { id: "p1", name: "Tester" } }), "p1", true)).toBe(true);
  });

  it("of a shared role goes on only in its open group: same role and phase", () => {
    const role = { name: "Auditor", shared: true as const };
    const m = mission({ plan: [sub("A1", { role, phase: "Audit" })] });
    const ares = member("Ares", "A1", { lane: "Auditor", shared: true, branch: "dummyplane/x-ares", report: done });
    const mm = { ...m, members: [ares] };
    expect(takesTask(mm, ares, queued("A2", { role, phase: "Audit" }), undefined, false)).toBe(true);
    expect(takesTask(mm, ares, queued("A3", { role, phase: "Fix" }), undefined, false)).toBe(false);
    // Its group committed: it takes nothing more.
    expect(takesTask({ ...mm, groups: [{ branch: "dummyplane/x-ares", commit: "abc" }] }, ares, queued("A2", { role, phase: "Audit" }), undefined, false)).toBe(false);
  });
});

describe("lanesOf, the selector the UI reads", () => {
  it("gives each lane its agents and tasks by status, in the order of the plan then the queue, the solo tasks last", () => {
    const m = mission({
      plan: [sub("Login", { lane: "api", card: "c1" }), sub("Page", { lane: "ui" }), sub("Docs")],
      queue: [queued("Logout", { lane: "api" }), queued("Tests", { lane: "tests" })],
      members: [
        member("Thor", "Login", { lane: "api", report: done, merged: true, past: [{ task: "Setup", status: "termine", summary: "", merged: true, spentMin: 1, budgetMin: 2, branch: "b" }] }),
        member("Loki", "Page", { lane: "ui", report: { ...done, status: "bloque" } }),
        member("Hela", "Docs"),
      ],
    });
    const lanes = lanesOf(m);
    expect(lanes.map((lane) => [lane.name, lane.kind, lane.width])).toEqual([
      ["api", "named", 1],
      ["ui", "named", 1],
      ["tests", "named", 1],
      ["", "solo", undefined],
    ]);
    const api = lanes[0];
    expect(api.agents).toEqual([{ name: "Thor", nodeId: "thor", state: "free", task: "Login" }]);
    expect(api.tasks.map((task) => [task.title, task.status, task.agent])).toEqual([
      ["Setup", "merged", "Thor"],
      ["Login", "merged", "Thor"],
      ["Logout", "waiting", undefined],
    ]);
    expect(api.tasks[1].card).toBe("c1");
    expect(api.counts).toMatchObject({ merged: 2, waiting: 1, working: 0 });
    expect(lanes[1].agents[0].state).toBe("blocked");
    expect(lanes[1].counts.blocked).toBe(1);
    expect(lanes[2].agents).toEqual([]);
    expect(lanes[3].tasks).toEqual([{ title: "Docs", status: "working", agent: "Hela", handoffs: [] }]);
  });

  it("lists a task handed on as handed in the lane it left, waiting in its new one, and the hand-off in both", () => {
    const handoff = { from: "Thor", to: "ui", why: "it is a page", at: 5, own: true as const };
    const m = mission({
      plan: [sub("Login", { lane: "api" }), sub("Page", { lane: "ui" })],
      queue: [queued("Login", { lane: "ui", handoffs: [handoff] })],
      members: [member("Thor", "Login", { lane: "api", abandoned: true, handedOff: { to: "ui", why: "it is a page", at: 5 } }), member("Loki", "Page", { lane: "ui" })],
    });
    const [api, ui] = lanesOf(m);
    expect(api.agents[0].state).toBe("handedOff");
    expect(api.tasks).toEqual([{ title: "Login", status: "handed", agent: "Thor", handoffs: [] }]);
    expect(ui.tasks.map((task) => [task.title, task.status])).toEqual([
      ["Page", "working"],
      ["Login", "waiting"],
    ]);
    expect(ui.tasks[1].handoffs).toEqual([handoff]);
    expect(ui.handoffs).toEqual([handoff]);
    expect(api.handoffs).toEqual([handoff]);
  });

  it("before the go-ahead, lists the plan's tasks as waiting", () => {
    const lanes = lanesOf(mission({ state: "plan", plan: [sub("Login", { role: { name: "Dev", maxAtOnce: 2 } }), sub("Linked", { agent: "Thor", lane: "Thor" })] }));
    expect(lanes.map((lane) => [lane.name, lane.kind, lane.tasks.map((task) => task.status)])).toEqual([
      ["Dev", "role", ["waiting"]],
      ["Thor", "named", ["waiting"]],
    ]);
  });

  it("keeps a task the queue started for a new agent solo: no lane named after that agent", () => {
    const m = mission({ plan: [sub("Login", { lane: "api" }), sub("Docs", { agent: "Hera" })], members: [member("Thor", "Login", { lane: "api" }), member("Hera", "Docs")] });
    expect(lanesOf(m).map((lane) => lane.name)).toEqual(["api", ""]);
    expect(laneNames(m)).toEqual(["api"]);
  });
});

describe("the lanes a hand-off may name", () => {
  it("are the mission's, then the roster's roles not planned yet, each once whatever its case", () => {
    const m = mission({ plan: [sub("Login", { lane: "api" })], queue: [queued("Page", { lane: "UI" })], members: [member("Thor", "Login", { lane: "API" })] });
    expect(laneNames(m, ["ui", "Reviewer"])).toEqual(["api", "UI", "Reviewer"]);
  });
});

describe("a mission saved with lanes", () => {
  it("reads back its tasks' lanes and hand-offs, and its members' lane, level and own hand-off", () => {
    const handoff = { from: "Thor", to: "ui", why: "a page", at: 5, teammate: "Loki", own: true as const };
    const saved = mission({
      plan: [sub("Login", { lane: "api", handoffs: [handoff] })],
      queue: [queued("Page", { lane: "ui", handoffs: [handoff] })],
      members: [member("Thor", "Login", { lane: "api", level: "eleve", abandoned: true, handedOff: { to: "ui", why: "a page", at: 5 } })],
    });
    const read = readMission(JSON.parse(JSON.stringify(saved)))!;
    expect(read.plan?.[0]).toMatchObject({ lane: "api", handoffs: [handoff] });
    expect(read.queue?.[0]).toMatchObject({ lane: "ui", handoffs: [handoff] });
    expect(read.members[0]).toMatchObject({ lane: "api", level: "eleve", handedOff: { to: "ui", why: "a page", at: 5 } });
  });

  it("drops what is unreadable", () => {
    const read = readMission({ state: "en_cours", maxAgents: 4, members: [], queue: [{ title: "T", brief: "b", budgetMin: 1, lane: 3, handoffs: [{ from: "A" }, "x"] }] })!;
    expect(read.queue?.[0]).toEqual({ title: "T", brief: "b", budgetMin: 1 });
  });
});

describe("a plan's lane", () => {
  const e = () => messages(agentMessages).plan;
  const planArgs = (task: Record<string, unknown>) => ({ nom: "Auth", tache: "Do auth", sous_taches: [{ titre: "Login", consigne: "b", agent: "nouveau", budget_min: 10, ...task }] });

  it("is read on a Generic fleet, from propose_plan and add_tasks alike", () => {
    const plan = proposedPlan(planArgs({ lane: " api " }), mission({ state: "redaction" }), []);
    expect(typeof plan !== "string" && plan.plan[0].lane).toBe("api");
    const tasks = proposedTasks({ tasks: [{ titre: "Logout", consigne: "b", budget_min: 10, lane: "api" }] }, mission({}), []);
    expect(typeof tasks !== "string" && tasks[0].lane).toBe("api");
  });

  it("is refused on a fleet with a type, whose lanes are its roles, and when it is no short name", () => {
    expect(proposedPlan(planArgs({ lane: "api" }), mission({ state: "redaction" }), [], [], [], undefined, undefined, true)).toBe(e().laneTyped(1));
    expect(proposedPlan(planArgs({ lane: "x".repeat(41) }), mission({ state: "redaction" }), [])).toBe(e().laneShape(1, 40));
    expect(proposedTasks({ tasks: [{ titre: "T", consigne: "b", budget_min: 10, lane: 3 }] }, mission({}), [])).toBe(e().laneShape(1, 40));
  });
});
