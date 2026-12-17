// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { focusNode } from "@/canvas/focusNode";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { freeSeat, holdSeat } from "./active";
import { handOffChain, MAX_HANDOFFS } from "./lanes";
import { missionMessages } from "./messages";
import { NEW_MISSION, type HandOffRecord, type Member, type Mission, type PastTask, type QueuedTask, type SubTask } from "./mission";
import { MissionPanel } from "./MissionPanel";

/**
 * The mission panel by lanes (docs/design/fleets.md, "Role lanes and hand-off"): each lane's agents and figures, what
 * its button opens, the hand-offs, why a lane's next task has not started, and the plan by lanes before the go-ahead.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./queue", async (importOriginal) => ({ ...(await importOriginal<typeof import("./queue")>()), pumpQueue: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = missionMessages;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.mocked(focusNode).mockClear();
  modelRouterStore.setState({ on: false, levels: {} });
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "w1",
    status: "ready",
  });
  mockIPC(() => null);
});

async function close() {
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
}

afterEach(async () => {
  await close();
  clearMocks();
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

/** The Fleet "chef" with its mission, shown in its panel. */
async function show(mission: Partial<Mission>) {
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: { ...NEW_MISSION, ...mission } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<MissionPanel nodeId="chef" />));
}

const running = (mission: Partial<Mission>) => show({ state: "en_cours", startedAt: 0, ...mission });

const task = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, agent: "nouveau", budgetMin: 30, ...extra });
const queued = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do ${title}`, budgetMin: 30, ...extra });
const member = (name: string, taskTitle: string, extra: Partial<Member> = {}): Member => ({
  nodeId: name.toLowerCase(),
  name,
  task: taskTitle,
  budgetMin: 30,
  linked: false,
  branch: `dummyplane/x-${name.toLowerCase()}`,
  worktree: `C:/w/${name.toLowerCase()}`,
  ...extra,
});
const done = { summary: "ok", status: "termine" as const, at: 1 };
const past = (title: string): PastTask => ({ task: title, status: "termine", summary: "ok", merged: true, spentMin: 6, budgetMin: 30, branch: "b" });
const handOff = (from: string, to: string, extra: Partial<HandOffRecord> = {}): HandOffRecord => ({ from, to, why: "needs a page", at: 1, ...extra });
const api = { lane: "api" };
const ui = { lane: "ui" };

const all = (selector: string, scope: ParentNode = host) => [...scope.querySelectorAll<HTMLElement>(selector)];
const one = (selector: string) => host.querySelector<HTMLElement>(selector);
const lane = (name: string) => one(`[data-lane="${name}"]`)!;
const laneNames = () => all("[data-lane]").map((li) => li.dataset.lane);
const membersIn = (name: string) => all("[data-member]", lane(name)).map((row) => row.dataset.member);
/** A lane's figures: which, and their words (the dot between two aside). */
const figures = (name: string) => all("[data-lane-count]", lane(name)).map((figure) => [figure.dataset.laneCount, figure.textContent!.replace(/ ·$/, "")]);
const doneIn = (name: string) => all("[data-lane-list='earlier'] [data-done]", lane(name)).map((row) => row.dataset.done);
const reasonOf = (title: string) => one(`[data-queued="${title}"] [data-task-facts]`)!.textContent;
const laneButton = (name: string) => lane(name).querySelector<HTMLButtonElement>("[data-lane-open]");

async function openLane(name: string) {
  expect(laneButton(name), `the lane "${name}" has nothing to open`).not.toBeNull();
  await act(async () => laneButton(name)!.click());
}

/** Whether Backspace typed on `target` reaches what stands around the panel, as the canvas does: it would delete the node. */
function backspaceHeard(target: Element) {
  const heard = vi.fn();
  host.addEventListener("keydown", heard);
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
  host.removeEventListener("keydown", heard);
  return heard.mock.calls.length > 0;
}

describe("a mission by lane", () => {
  it("gives each lane its agents and its figures, in the plan's order, the one-off tasks last", async () => {
    await running({
      plan: [task("Typo"), task("Login", api), task("Page", ui)],
      members: [member("Hela", "Typo"), member("Thor", "Login", { ...api, report: done, merged: true }), member("Loki", "Page", { ...ui, report: done })],
      queue: [queued("Logout", api)],
    });
    expect(one("[data-lanes]")!.getAttribute("aria-label")).toBe(t.lanes.label);
    expect(laneNames()).toEqual(["api", "ui", ""]);
    expect(all("[data-lane]").map((li) => li.querySelector("span")!.textContent)).toEqual(["api", "ui", t.lanes.solo]);
    expect([membersIn("api"), membersIn("ui"), membersIn("")]).toEqual([["Thor"], ["Loki"], ["Hela"]]);
    expect(figures("api")).toEqual([
      ["queued", t.lanes.queued(1)],
      ["merged", t.lanes.merged(1)],
    ]);
    expect(figures("ui")).toEqual([["toMerge", t.lanes.toMerge(1)]]);
    expect(figures("")).toEqual([]);
    // The track: a segment a task, in the order the lane goes through them; the one-off tasks are no line.
    expect(all("[data-lane-track] [data-track]", lane("api")).map((segment) => segment.dataset.track)).toEqual(["merged", "waiting"]);
    expect(all("[data-lane-track] [data-track]", lane("ui")).map((segment) => segment.dataset.track)).toEqual(["reported"]);
    expect(lane("").querySelector("[data-lane-track]")).toBeNull();
    // A lane the plan named is one agent wide: its one row says it.
    expect(one("[data-lane-width]")).toBeNull();
  });

  it("draws every lane of many, and keeps a long name whole in its title", async () => {
    const names = Array.from({ length: 12 }, (_, i) => (i === 0 ? "Accessibility and motion review of the checkout" : `lane ${i}`));
    await running({ plan: [], members: [], queue: names.map((name, i) => queued(`Task ${i}`, { lane: name })) });
    expect(laneNames()).toEqual(names);
    const heading = lane(names[0]).querySelector("span")!;
    expect([heading.textContent, heading.title]).toEqual([names[0], names[0]]);
  });

  it("opens what a lane holds from its figures: what waits in it and what is in", async () => {
    await running({
      plan: [task("Login", api), task("Signup", api)],
      members: [member("Thor", "Signup", { ...api, past: [past("Login")] })],
      queue: [queued("Logout", api), queued("Reset", api)],
    });
    const button = laneButton("api")!;
    // Its name is its words, then the lane it is about.
    expect(button.hasAttribute("aria-label")).toBe(false);
    for (const words of [t.lanes.queued(2), t.lanes.merged(1), t.lanes.of("api")]) expect(button.textContent).toContain(words);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(one("[data-lane-details]")).toBeNull();
    expect(one("[data-queued]")).toBeNull();

    await openLane("api");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const details = document.getElementById(button.getAttribute("aria-controls")!);
    expect(details).toBe(lane("api").querySelector("[data-lane-details]"));
    const waiting = lane("api").querySelector("[data-lane-list='queue']")!;
    expect(waiting.getAttribute("aria-label")).toBe(t.lanes.lists.queued);
    expect(all("[data-queued]", waiting).map((row) => row.dataset.queued)).toEqual(["Logout", "Reset"]);
    expect(lane("api").querySelector("[data-lane-list='earlier']")!.getAttribute("aria-label")).toBe(t.lanes.lists.earlier);
    expect(doneIn("api")).toEqual(["Login"]);
    const login = one("[data-done='Login']")!;
    for (const words of ["Thor", `${t.report.termine}${t.merged}`, t.spent(6, 30)]) expect(login.textContent).toContain(words);

    await openLane("api");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(one("[data-lane-details]")).toBeNull();
  });

  it("keeps the keys typed on a lane's button from the canvas", async () => {
    await running({ plan: [task("Login", api)], members: [member("Thor", "Login", api)], queue: [queued("Logout", api)] });
    // The check hears a key that does get through.
    expect(backspaceHeard(host)).toBe(true);
    expect(backspaceHeard(laneButton("api")!)).toBe(false);
  });

  it("counts what its agents' rows do not show, the agents that left listed among what it went through", async () => {
    await running({
      plan: [task("A", api), task("B", api), task("C", api)],
      members: [
        member("Hela", "A", { ...api, abandoned: true, report: { ...done, status: "echec" } }),
        member("Odin", "B", { ...api, abandoned: true, report: { ...done, status: "bloque" } }),
        member("Sif", "C", { ...api, handedTo: "Thor" }),
        member("Thor", "C", api),
      ],
    });
    expect(membersIn("api")).toEqual(["Thor"]);
    expect(figures("api")).toEqual([
      ["failed", t.lanes.failed(1)],
      ["blocked", t.lanes.blocked(1)],
      ["reassigned", t.lanes.reassigned(1)],
    ]);
    await openLane("api");
    expect(doneIn("api")).toEqual(["A", "B", "C"]);
    expect(one("[data-done='C']")!.textContent).toContain("Sif → Thor");
  });

  it("says a lane with nothing under way nor to come in a line of its tasks, until it is opened", async () => {
    await running({ plan: [task("Login", api), task("Logout", api)], members: [member("Thor", "Logout", { ...api, report: done, merged: true, cleanedUp: true, past: [past("Login")] })] });
    expect(membersIn("api")).toEqual([]);
    const over = lane("api").querySelector<HTMLElement>("[data-lane-over]")!;
    expect([over.textContent, over.title]).toEqual(["Login, Logout", "Login, Logout"]);
    await openLane("api");
    expect(one("[data-lane-over]")).toBeNull();
    expect(doneIn("api")).toEqual(["Login", "Logout"]);
  });

  it("says a finished mission's waiting tasks are not started, never queued", async () => {
    await show({
      state: "terminee",
      startedAt: 0,
      endedAt: 1,
      plan: [task("Login", api)],
      members: [member("Thor", "Login", { ...api, sentAt: 0, report: done, merged: true })],
      queue: [queued("Logout", api), queued("Reset", api)],
    });
    expect(figures("api")[0]).toEqual(["queued", t.lanes.notStarted(2)]);
    expect(lane("api").textContent).not.toContain(t.lanes.queued(2));
    const logout = one("[data-queued='Logout']")!;
    expect(logout.querySelector("span")!.textContent).toBe(t.lanes.lists.notStarted);
    expect(logout.querySelector("[data-task-facts]")).toBeNull();
    await openLane("api");
    const waiting = lane("api").querySelector("[data-lane-list='queue']")!;
    expect(waiting.getAttribute("aria-label")).toBe(t.lanes.lists.notStarted);
    expect(all("[data-queued]", waiting).map((row) => row.dataset.queued)).toEqual(["Reset"]);
  });
});

describe("an agent's name", () => {
  it("brings its terminal up, and is plain text once its terminal is gone", async () => {
    await nodesStore.getState().create("thor", { workspaceId: "w1", kind: "terminal", payload: { title: "thor", name: "thor", agent: "claude", cwd: "C:/p", shell: "default", command: "" } });
    await running({ plan: [task("Login", api), task("Page", ui)], members: [member("Thor", "Login", api), member("Loki", "Page", ui)] });
    const show = one("[data-member='Thor'] [data-member-show]")!;
    expect([show.tagName, show.textContent, show.getAttribute("aria-label")]).toEqual(["BUTTON", "Thor", t.lanes.show("Thor")]);
    await act(async () => show.click());
    expect(focusNode).toHaveBeenCalledWith("thor");
    expect(one("[data-member='Loki'] [data-member-show]")).toBeNull();
    expect(one("[data-member='Loki']")!.textContent).toContain("Loki");
  });
});

describe("a hand-off", () => {
  const own = handOff("Thor", "ui", { own: true });
  const moved = queued("Login", { ...ui, handoffs: [own] });
  const handedOff = member("Thor", "Login", { ...api, sentAt: 0, abandoned: true, handedOff: { to: "ui", why: own.why, at: own.at } });

  it("stands in view on the waiting task, in its new lane: from whom, from which lane and why", async () => {
    await running({
      plan: [task("Login", api), task("Page", ui)],
      members: [member("Thor", "Login", api), member("Loki", "Page", ui)],
      queue: [queued("Form", { ...ui, handoffs: [handOff("Thor", "ui")] })],
    });
    // Somebody is at work there: it is in view for being handed over, not for being next.
    const form = lane("ui").querySelector("[data-lane-shown] [data-queued='Form']")!;
    expect(form.querySelector("span")!.textContent).toBe(t.lanes.lists.queued);
    expect(form.querySelector("[data-hand-off='in']")!.textContent).toBe(t.handOff.in("Thor", "api", "needs a page"));
    expect(form.querySelector("[data-hand-off-limit]")).toBeNull();
  });

  it("of an agent's own task reads 'handed on' on its row, with where it went and no running clock", async () => {
    await running({ plan: [task("Login", api)], members: [handedOff], queue: [moved] });
    const row = one("[data-member='Thor']")!;
    expect(row.querySelector("[data-member-state]")!.textContent).toBe(t.handOff.state);
    expect(row.querySelector("[data-hand-off='out']")!.textContent).toBe(t.handOff.out("ui", "needs a page"));
    expect(row.querySelector("[data-budget]")).toBeNull();
    expect(figures("api")).toEqual([]);
    expect(one("[data-queued='Login'] [data-hand-off='in']")!.textContent).toBe(t.handOff.in("Thor", "api", "needs a page"));
  });

  it("is under 'Handed on' once the agent took another task", async () => {
    await running({ plan: [task("Login", api), task("Logout", api)], members: [member("Thor", "Logout", api)], queue: [moved] });
    expect(one("[data-member='Thor'] [data-hand-off]")).toBeNull();
    expect(figures("api")).toEqual([["handedOn", t.lanes.handedOn(1)]]);
    await openLane("api");
    const list = lane("api").querySelector("[data-lane-list='handed-on']")!;
    expect(list.getAttribute("aria-label")).toBe(t.lanes.lists.handedOn);
    expect(list.querySelector("[data-handed-on='Login'] [data-hand-off='out']")!.textContent).toBe(t.handOff.out("ui", "needs a page"));
  });

  it("made as many times as a task may be says so and the whole way it went, with nothing to open", async () => {
    const handoffs = Array.from({ length: MAX_HANDOFFS }, (_, i) => handOff(i % 2 ? "Loki" : "Thor", i % 2 ? "api" : "ui", { at: i }));
    await running({ plan: [task("Page", ui)], members: [member("Loki", "Page", ui)], queue: [queued("Form", { ...ui, handoffs })] });
    const form = one("[data-queued='Form']")!;
    expect(form.querySelector("[data-hand-off-limit]")!.textContent).toBe(t.handOff.limit(MAX_HANDOFFS));
    expect(form.textContent).toContain(handOffChain(handoffs));
    expect(lane("ui").querySelector("[data-lane-count='queued'] > span")!.className).toContain("text-dp-wait");
  });

  it("made as many times as a task may be keeps its whole way once an agent is on it, and asks nothing any more", async () => {
    const handoffs = Array.from({ length: MAX_HANDOFFS }, (_, i) => handOff(i % 2 ? "Loki" : "Thor", i % 2 ? "api" : "ui", { at: i }));
    await running({ plan: [task("Form", { ...ui, handoffs })], members: [member("Loki", "Form", ui)] });
    const row = one("[data-member='Loki']")!;
    expect(row.querySelector("[data-hand-off-chain]")!.textContent).toBe(handOffChain(handoffs));
    expect(row.querySelector("[data-hand-off-limit]")).toBeNull();
  });
});

describe("why the next task of a lane nobody works in has not started", () => {
  const next = (title: string) => one(`[data-queued="${title}"]`)!.querySelector("span")!.textContent;

  it("is the task it waits for", async () => {
    await running({ plan: [task("Page", ui)], members: [member("Loki", "Page", ui)], queue: [queued("Docs", { lane: "docs", waitsFor: ["Page"] })] });
    expect(next("Docs")).toBe(t.lanes.next);
    expect(reasonOf("Docs")).toBe(t.waitsFor("Page"));
  });

  it("is its phase's gate", async () => {
    await running({
      flow: {
        phases: [
          { title: "Build", gate: "Right app?", roles: [] },
          { title: "Ship", gate: "Ship it?", roles: [] },
        ],
        approval: "whole",
        opened: ["Build"],
        planned: ["Build", "Ship"],
      },
      plan: [task("Page", { ...ui, phase: "Build" })],
      members: [member("Loki", "Page", { ...ui, report: done, merged: true })],
      queue: [queued("Release", { lane: "ops", phase: "Ship" })],
    });
    expect(next("Release")).toBe(t.lanes.next);
    expect(reasonOf("Release")).toBe(t.hold.next.gate("Ship"));
  });

  it("is a seat, until an agent is on its way", async () => {
    await running({ plan: [], members: [], queue: [queued("Docs", { lane: "docs" })] });
    expect(reasonOf("Docs")).toBe(t.lanes.seat);
    await act(async () => holdSeat("chef", "Docs"));
    try {
      expect(reasonOf("Docs")).toBe(t.lanes.starting);
    } finally {
      await act(async () => freeSeat("chef", "Docs"));
    }
    expect(reasonOf("Docs")).toBe(t.lanes.seat);
  });

  it("is an agent on its way for a one-off task too, in the last lane of a mission that has others", async () => {
    await running({ plan: [task("Login", { lane: "api" })], members: [member("Thor", "Login", { lane: "api" })], queue: [queued("Docs")] });
    expect(reasonOf("Docs")).toBe(t.lanes.seat);
    await act(async () => holdSeat("chef", "Docs"));
    try {
      expect(reasonOf("Docs")).toBe(t.lanes.starting);
    } finally {
      await act(async () => freeSeat("chef", "Docs"));
    }
  });
});

describe("a mission with no lane", () => {
  it("keeps one row a task and its queue, planned as one-off tasks or saved before lanes", async () => {
    for (const plan of [[task("Login")], undefined]) {
      await running({ plan, members: [member("Batman", "Login")], queue: [queued("API")] });
      expect(one("[data-lanes]")).toBeNull();
      expect(one("[data-lane]")).toBeNull();
      expect(one("[data-laneless] [data-member='Batman']")).not.toBeNull();
      expect(one("[data-laneless] [data-queue]")!.textContent).toContain(t.queued(1));
      await close();
    }
    await running({ members: [] });
  });

  it("draws no empty frame with nobody and nothing waiting", async () => {
    await running({ members: [] });
    const flat = one("[data-laneless]")!;
    expect(flat.children).toHaveLength(0);
    expect(flat.className).toContain("empty:hidden");
  });
});

describe("the plan by lanes", () => {
  const plan = [
    task("Login", { ...api, phase: "Build", level: "faible", budgetMin: 10 }),
    task("Logout", { ...api, phase: "Build", level: "eleve", budgetMin: 20, waitsFor: ["Login"] }),
    task("Copy", { agent: "Thor", lane: "Thor" }),
    task("Guide", { lane: "docs", phase: "Build" }),
    task("Notes", { lane: "docs", phase: "Ship", agent: "Loki" }),
    task("Typo", { waitsFor: ["Logout"] }),
    task("Badge", { waitsFor: ["Logout"] }),
  ];
  const planLane = (name: string) => one(`[data-plan-lane="${name}"]`)!;
  const shared = (name: string) => planLane(name).firstElementChild!.querySelector("[data-task-facts]")?.textContent;
  const planTask = (title: string) => one(`[data-plan-task="${title}"]`)!;
  const own = (title: string) => planTask(title).querySelector("[data-task-facts]")?.textContent;

  it("says once under a lane's name what its tasks share, and on each task what sets it apart", async () => {
    await show({ state: "plan", router: true, plan });
    expect(all("[data-plan-lane]").map((li) => li.dataset.planLane)).toEqual(["api", "Thor", "docs", ""]);
    expect(one("h3")!.textContent).toContain(t.planSize(7, 3));
    expect(planLane("").querySelector("span")!.textContent).toBe(t.lanes.solo);

    expect(shared("api")).toBe([t.newAgent, t.typed.phase("Build")].join(" · "));
    expect([own("Login"), own("Logout")]).toEqual([undefined, t.waitsFor("Login")]);
    expect(planTask("Login").textContent).toContain(`${t.level.faible} · Haiku 5.5`);
    expect(planTask("Login").textContent).toContain(`10 ${t.min}`);
    expect(planTask("Logout").textContent).toContain(`${t.level.eleve} · `);
    expect(planTask("Logout").textContent).toContain(`20 ${t.min}`);
    expect(planTask("Login").textContent).not.toContain(t.newAgent);

    // The linked agent gave the lane its name.
    expect(shared("Thor")).toBe(t.linkedAgent);

    // Tasks that differ say their own.
    expect(shared("docs")).toBeUndefined();
    expect([own("Guide"), own("Notes")]).toEqual([t.typed.phase("Build"), t.typed.phase("Ship")]);
    expect(planTask("Guide").textContent).toContain(`${t.newAgent} · 30`);
    expect(planTask("Notes").textContent).toContain("Loki · 30");

    expect(shared("")).toBe([t.newAgent, t.waitsFor("Logout")].join(" · "));
    expect([own("Typo"), own("Badge")]).toEqual([undefined, undefined]);
  });

  it("gives the briefs on demand, whole, and keeps the keys typed on that button from the canvas", async () => {
    const brief = "Read the form.\nThen wire it to the API, and say what you could not check.";
    await show({ state: "plan", plan: [task("Login", { ...api, brief })] });
    const button = () => one("[data-plan-briefs]")!;
    expect(button().textContent).toBe(t.showBriefs);
    expect(one("[data-plan-brief]")).toBeNull();
    expect(backspaceHeard(button())).toBe(false);
    await act(async () => button().click());
    expect(button().textContent).toBe(t.hideBriefs);
    expect(one("[data-plan-brief]")!.textContent).toBe(brief);
    await act(async () => button().click());
    expect(one("[data-plan-brief]")).toBeNull();
  });

  it("is the list of its tasks when it has no lane", async () => {
    await show({ state: "plan", plan: [task("Login"), task("API", { waitsFor: ["Login"] })] });
    expect(one("[data-plan-lanes]")).toBeNull();
    expect(one("h3")!.textContent).toContain(t.planSize(2, 0));
    expect(all("ol [data-plan-task]").map((row) => row.dataset.planTask)).toEqual(["Login", "API"]);
    expect(planTask("API").textContent).toContain(`${t.newAgent} · 30 ${t.min}`);
    expect([own("Login"), own("API")]).toEqual([undefined, t.waitsFor("Login")]);
  });
});
