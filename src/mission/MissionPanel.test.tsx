// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, beforeAll, expect, it, vi, beforeEach } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import type { AgentId } from "@/ipc/pty";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { cleanMission, launchMission } from "./launch";
import { NEW_MISSION, type Mission } from "./mission";
import { readLadders } from "./router";
import { MissionPanel } from "./MissionPanel";
import { missionOf, setMission } from "./store";
import { stopMission } from "./stop";
import { focusNode } from "@/canvas/focusNode";
import { answerConfirm } from "@/components/confirm";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { notify } from "./events";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { boardChoices, chosenBoard, NEW_BOARD, setMissionBoard } from "@/kanban/fleetBoards";
import { answerLand, landAgain, refusedStore, type LandRefusal } from "./land";
import { answerLeftovers, askLeftovers, leftoversStore } from "./leftovers";
import { tabTo } from "@/components/ui/tabTo";
import { setAnswerHold } from "@/lib/answerHold";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

vi.mock("@excalidraw/excalidraw", () => ({}));
// The real endMission: "Stop the mission" ends the mission through it (./stop.ts).
vi.mock("./launch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./launch")>()),
  launchMission: vi.fn(() => Promise.resolve()),
  cleanMission: vi.fn(() => Promise.resolve({ removed: ["auth-batman", "auth"], kept: [] as string[], open: [] })),
}));
vi.mock("./events", async (importOriginal) => ({ ...(await importOriginal<typeof import("./events")>()), notify: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));
// The canvas's boards, as the go-ahead's picker reads them (`boardChoices` reads the scene, which this test has not).
vi.mock("@/kanban/fleetBoards", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/kanban/fleetBoards")>()),
  boardChoices: vi.fn(() => [{ id: "new", title: "New board" }]),
  chosenBoard: vi.fn(() => "new"),
  setMissionBoard: vi.fn(() => true),
}));
vi.mock("./land", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./land")>()),
  answerLand: vi.fn(() => Promise.resolve()),
  landAgain: vi.fn(() => Promise.resolve()),
}));
vi.mock("./leftovers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./leftovers")>()),
  askLeftovers: vi.fn(() => Promise.resolve({ text: "" })),
  answerLeftovers: vi.fn(() => Promise.resolve()),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** The app's confirm dialog, mounted by the tests that answer it. */
let dialogRoot: Root | null = null;
beforeAll(() => mockIPC(() => undefined));
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  // The question stores are the module's: a question left open would answer the next test's.
  answerConfirm(false);
  leftoversStore.setState({ asks: {} });
  if (dialogRoot) {
    const mounted = dialogRoot;
    dialogRoot = null;
    await act(async () => mounted.unmount());
  }
});


// OpenUI loads on demand; its first load (zod, the parser) is slow under the full suite's load: warmed here, not in a test.
beforeAll(async () => {
  await Promise.all([import("@/openui/plainText"), import("@/openui/kit/KitOutputView")]);
}, 60_000);
async function show(mission?: Partial<Mission>, agent?: AgentId) {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      ...(mission ? { mission: { ...NEW_MISSION, ...mission } } : {}),
      // A Fleet runs on the CLI its session names; one with no session yet is Claude's.
      ...(agent ? { session: { title: "Chef", name: "Chef", agent, cwd: "C:/p", shell: "default" as const, command: "" } } : {}),
    },
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<MissionPanel nodeId="chef" />));
}

/** Types in a React-controlled field as a person would. */
function type(field: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
/** "Max active agents": the field its visible label names (no aria-label overrides it). */
function maxAgents(scope: ParentNode = host): HTMLInputElement | null {
  const label = [...scope.querySelectorAll("label")].find((l) => l.textContent === "Max active agents");
  return label ? document.getElementById(label.htmlFor) as HTMLInputElement | null : null;
}
/** The settings fold into one line of their values; a click unfolds them. */
const settingsToggle = () => host.querySelector<HTMLButtonElement>("[data-mission-body] button[aria-expanded]")!;
async function openSettings() {
  await act(async () => settingsToggle().click());
}
/** The model router's checkbox: in plain view, no fold to open first. */
const routerSwitch = () => host.querySelector<HTMLButtonElement>('[aria-label="Model router"]');
/** The status line: its dot, and all its words (state, then its facts). Its header is the keyboard's home (`focusHome`). */
const dotOf = () => host.querySelector("header [data-status]")!.getAttribute("data-status");
const statusText = () => host.querySelector("header[data-mission-status] [data-status-line]")!.textContent ?? "";
const foot = () => host.querySelector<HTMLElement>("[data-mission-foot]")!;
const labelsIn = (scope: ParentNode) => [...scope.querySelectorAll("button")].map((b) => b.textContent);
/** Two frames on: where `focusHome` has sent the keyboard once an answer took its control away. */
const frames = () =>
  act(async () => {
    for (let frame = 0; frame < 2; frame++) await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });

const planOf65 = [
  { title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 },
  { title: "API", brief: "Fais l'API", agent: "Robin", budgetMin: 45 },
];
/** Land's question as `land` asks it: the mission's branch, the commits main would get. */
const landQuestion = { target: "main", branch: "dummyplane/auth", tip: "abc", commits: ["a1b2c3d API"], count: 1, fastForward: true, at: 7 };
/** The leftovers' question for the Fleet "chef", with one worktree and one branch. */
const oneLeftover = {
  at: 9,
  project: "C:/code/proj",
  leftovers: {
    target: "main",
    keptFolder: "C:\\code\\proj.worktrees\\.kept",
    worktrees: [{ name: "alpha-thor", path: "C:\\code\\proj.worktrees\\alpha-thor", branch: "dummyplane/alpha-thor", wip: false, moves: [], moveCount: 0, gone: false }],
    branches: [{ name: "dummyplane/alpha", head: "a1" }],
    trash: [],
    strays: [],
  },
};
const asksLeftovers = () => act(async () => leftoversStore.setState({ asks: { chef: oneLeftover } }));

beforeEach(() => {
  // The router as before Settings had one: only a switch set on routes. The global setting has its own tests.
  modelRouterStore.setState({ on: false, levels: {} });
});

it("sets the mission's team size before the plan, and no global budget any more", async () => {
  await show();
  await openSettings();
  expect(host.querySelector('[aria-label="Global budget (minutes)"]')).toBeNull();
  expect(host.textContent).not.toContain("budget");
  await act(async () => type(maxAgents()!, "12"));
  expect(missionOf(nodesStore.getState().nodes.chef)).toMatchObject({ state: "redaction", maxAgents: 8 });
});

it("turns the model router on, and shows each sub-task's level and model", async () => {
  await show({ state: "plan", name: "Auth", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20, level: "faible" }] });
  expect(host.textContent).toContain("low");
  expect(host.textContent).not.toContain("Haiku 5.5");
  // The switch is in view with the Settings fold shut: nothing to open to find it.
  expect(settingsToggle().getAttribute("aria-expanded")).toBe("false");
  await act(async () => routerSwitch()!.click());
  expect(missionOf(nodesStore.getState().nodes.chef)?.router).toBe(true);
  expect(host.textContent).toContain("low · Haiku 5.5");
  expect(settingsToggle().getAttribute("aria-expanded")).toBe("false");
});

it("shows the model router as its own row while the mission is set up, before any plan and in a night", async () => {
  for (const mission of [undefined, { state: "plan" as const, plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }] }, { overnight: true }]) {
    await show(mission);
    const row = routerSwitch()!;
    expect(row).not.toBeNull();
    // Outside the fold, and named by its visible label, whose hint says what it does.
    expect(host.querySelector("#" + settingsToggle()?.getAttribute("aria-controls"))?.contains(row) ?? false).toBe(false);
    expect(row.getAttribute("aria-checked")).toBe("false");
    expect(row.labels?.[0]?.textContent ?? "Model router").toBe("Model router");
    await act(async () => row.click());
    expect(missionOf(nodesStore.getState().nodes.chef)?.router).toBe(true);
    expect(routerSwitch()!.getAttribute("aria-checked")).toBe("true");
    await act(async () => routerSwitch()!.click());
    // Off is stored as set: it holds whatever Settings becomes, until Follow Settings beside it unsets it.
    expect(missionOf(nodesStore.getState().nodes.chef)?.router).toBe(false);
    const follow = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Follow Settings")!;
    await act(async () => follow.click());
    expect(missionOf(nodesStore.getState().nodes.chef)?.router).toBeUndefined();
    expect([...host.querySelectorAll("button")].some((button) => button.textContent === "Follow Settings")).toBe(false);
    await act(async () => root.unmount());
    host.remove();
  }
  // Re-mounted for the afterEach that unmounts it.
  await show();
});

it("shows the model router for a Fleet on Claude and on Codex, whose team takes the models Settings maps", async () => {
  await show({}, "claude");
  expect(routerSwitch()).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
  await show({}, "codex");
  expect(routerSwitch()).not.toBeNull();
  // Its other settings stay.
  expect(settingsToggle().textContent).toBe("Settingsup to 4 agents at once");
});

it("shows the model router only until the go-ahead: the team's rows carry the models after", async () => {
  await show({ state: "lancement", router: true, plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20, level: "faible" }] });
  expect(routerSwitch()).toBeNull();
  await act(async () => root.unmount());
  host.remove();
  await show({ state: "en_cours", router: true, members: [{ nodeId: "a", name: "Batman", task: "Login", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 0, model: "claude-haiku-5-5" }] });
  expect(routerSwitch()).toBeNull();
  expect(host.querySelector('[data-member="Batman"]')?.textContent).toContain("Haiku 5.5");
});

it("shows the plan and gives the go-ahead", async () => {
  await show({ state: "plan", name: "Auth", task: "Ajoute l'authentification", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }] });
  // The plan reads as its lanes: the briefs are a press away, whole.
  expect(host.textContent).not.toContain("Fais le login");
  await act(async () => button("Show briefs").click());
  expect(host.querySelector("[data-plan-brief]")!.textContent).toBe("Fais le login");
  expect(host.textContent).toContain("20 agent minutes");
  expect(host.textContent).not.toContain("real time");
  await act(async () => button("Start the mission").click());
  expect(launchMission).toHaveBeenCalledWith("chef");
});

it("shows the group a new agent will join", async () => {
  await show({ state: "plan", name: "Auth", plan: [{ title: "Style", brief: "Fais le style", agent: "nouveau", budgetMin: 20, group: { id: "g1", name: "Interface" } }] });
  // `NEW_AGENT` ("nouveau") is the plan's internal id: the user reads "new agent".
  expect(host.textContent).toContain("new agent → Interface · 20 min");
  expect(host.textContent).not.toContain("nouveau");
});

it("opens Night mission from its settings, and marks a night", async () => {
  await show();
  expect(host.textContent).toContain("Overnight run");
  await act(async () => button("Overnight run").click());
  expect(document.body.textContent).toContain("Prepare the night");
  await act(async () => root.unmount());
  host.remove();
  await show({ overnight: true });
  expect(host.querySelector("header")?.textContent).toContain("overnight");
});

it("keeps the night's choices in view, to change or call off until its team is formed", async () => {
  await show({ overnight: true, budgetMin: 480, maxAgents: 3, tickets: { kind: "linear", team: "ENG", label: "overnight" }, permission: "edits", autoLaunch: true });
  const night = host.querySelector("[data-night]")!;
  expect(night.textContent).toContain("Away8 h");
  expect(night.textContent).toContain("Agents3 at once");
  expect(night.textContent).toContain("TicketsLinear · team ENG · label overnight");
  expect(night.textContent).toContain("UnaskedEdit files");
  expect(night.textContent).toContain("StartAs soon as the plan is ready");
  // A night sets its own team size, so no Settings fold is left: the router stays in view on its own row.
  expect(settingsToggle()).toBeNull();
  expect(routerSwitch()?.getAttribute("aria-checked")).toBe("false");
  await act(async () => button("Change the night").click());
  expect(document.body.textContent).toContain("Change the night");
  expect(document.querySelector<HTMLInputElement>('[aria-label="Time away (hours)"]')!.value).toBe("8");
  await act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click());
  await act(async () => button("Cancel the night").click());
  expect(missionOf(nodesStore.getState().nodes.chef)).toMatchObject({ overnight: undefined, budgetMin: undefined, tickets: undefined, permission: undefined });
  expect(host.querySelector("[data-night]")).toBeNull();
  expect(button("Overnight run")).toBeDefined();
});

it("shows a running night read-only, with the time it still has", async () => {
  await show({ state: "en_cours", overnight: true, budgetMin: 480, startedAt: Date.now() - 60 * 60_000, tickets: { kind: "backlog" }, permission: "work", members: [] });
  const night = host.querySelector("[data-night]")!;
  expect(night.textContent).toContain("Away8 h · 420 min left");
  expect(night.textContent).toContain("UnaskedEdit and run");
  expect(night.querySelector("button")).toBeNull();
  expect(host.querySelector("header")!.textContent).toContain("overnight · 420 min left");
  // Its settings stand while the night is not over: no morning report yet.
  expect(host.querySelector("[data-morning]")).toBeNull();
});

it("gives way, once its night is over, to the morning report: the night's settings no longer push it down", async () => {
  const member = { nodeId: "a", name: "Batman", task: "Login", budgetMin: 20, linked: false, branch: "dummyplane/nuit-batman", worktree: "w", sentAt: 0, report: { summary: "Login fait", status: "termine" as const, at: 10 * 60_000 } };
  // The 480 minutes ran out an hour ago: the report shows while the mission still runs.
  await show({ state: "en_cours", overnight: true, budgetMin: 480, startedAt: Date.now() - 540 * 60_000, members: [member] });
  expect(host.querySelector("[data-morning]")).not.toBeNull();
  expect(host.querySelector("[data-night]")).toBeNull();
  expect(host.querySelector("[data-mission-body]")!.textContent).not.toContain("Overnight run");
  // The report is the body's first part, not under six rows of settings.
  expect(host.querySelector("[data-mission-body]")!.firstElementChild).toBe(host.querySelector("[data-morning]"));
  // Its status says so, not "In progress · 0 min left": the night's figures head the report, one next step follows.
  expect(statusText()).toContain("Morning report");
  expect(statusText()).not.toContain("In progress");
  expect(statusText()).not.toContain("0 min left");
  expect(host.querySelector("header")!.textContent).toContain("overnight");
  expect(host.querySelector("[data-morning-figures]")!.textContent).toBe("1 done");
  expect(host.querySelector("[data-morning-next]")!.textContent).toBe("Stop the mission below: nothing runs any more");
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  // Before its end: the settings, and no report.
  await show({ state: "en_cours", overnight: true, budgetMin: 480, startedAt: Date.now() - 60 * 60_000, members: [member] });
  expect(host.querySelector("[data-night]")).not.toBeNull();
  expect(host.querySelector("[data-morning]")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  // Planned, not started: the night's settings are what the user changes or calls off.
  await show({ state: "plan", overnight: true, budgetMin: 480, plan: planOf65 });
  expect(host.querySelector("[data-night]")).not.toBeNull();
  expect(host.querySelector("[data-morning]")).toBeNull();
});

it("shows the morning report of a night, what to check first", async () => {
  await show({
    state: "terminee", overnight: true, budgetMin: 480, startedAt: 0, endedAt: 60 * 60_000, summary: "Bilan", handChecks: ["Relire la migration"],
    queue: [{ title: "Docs", brief: "b", budgetMin: 10 }],
    members: [
      { nodeId: "a", name: "Batman", task: "Login", budgetMin: 20, linked: false, branch: "dummyplane/nuit-batman", worktree: "w", sentAt: 0, merged: true, report: { summary: "Login fait", status: "termine", at: 10 * 60_000 } },
      { nodeId: "b", name: "Aquaman", task: "API", budgetMin: 20, linked: false, branch: "dummyplane/nuit-aquaman", worktree: "w", sentAt: 0, report: { summary: "Coincé", status: "bloque", at: 5 * 60_000 } },
      { nodeId: "c", name: "Cyborg", task: "Tests", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 0 },
    ],
  });
  const report = host.querySelector("[data-morning]")!.textContent;
  expect(report).toContain("Morning report");
  expect(report).toContain("60 / 480 min");
  expect(report).toContain("To check by hand (1)");
  expect(report).toContain("Relire la migration");
  expect(report).toContain("Done (1)");
  expect(report).toContain("dummyplane/nuit-batman");
  expect(report).toContain("Morning report60 / 480 min1 done · 1 blocked · 1 not finished · 1 in the queueClean up the mission below once you have read thisTo check by hand (1)Relire la migrationDone (1)Login · mergedBatman · 10 / 20 minLogin faitdummyplane/nuit-batmanFailed or blocked (1)APIblockedAquaman · 5 / 20 minCoincédummyplane/nuit-aquamanNot finished (1)TestsCyborg · 60 / 20 minbLeft in the queue: Docs");
  expect(report).toContain("blocked");
  expect(report).toContain("Not finished (1)");
  expect(report).toContain("Left in the queue: Docs");
});

it("shows it in English", async () => {
  await show({ state: "terminee", overnight: true, budgetMin: 60, startedAt: 0, endedAt: 60_000, summary: "x", members: [{ nodeId: "a", name: "Batman", task: "Login", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 0, report: { summary: "ok", status: "echec", at: 1 } }] });
  const report = host.querySelector("[data-morning]")!.textContent;
  expect(report).toContain("Morning report");
  expect(report).toContain("Failed or blocked (1)");
});

it("shows no morning report outside a night", async () => {
  await show({ state: "terminee", summary: "x", members: [] });
  expect(host.querySelector("[data-morning]")).toBeNull();
});

it("shows the tasks waiting in the queue", async () => {
  await show({ state: "plan", name: "Auth", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }], queue: [{ title: "API", brief: "b", budgetMin: 30 }, { title: "Docs", brief: "b", budgetMin: 10 }] });
  expect(host.querySelector("[data-queue]")?.textContent).toContain("Queued (2)");
  expect(host.querySelector("[data-queue]")?.textContent).toContain("API");
  expect(host.querySelector("[data-queue]")?.textContent).toContain("Docs");
});

it("calls the queue of a finished mission 'Not started', no agent being left to take its tasks, and Waiting while it can still be taken", async () => {
  const queue = [{ title: "API", brief: "b", budgetMin: 30 }, { title: "Docs", brief: "b", budgetMin: 10 }];
  await show({ state: "en_cours", name: "Auth", members: [], queue });
  expect(host.querySelector("[data-queue] span")?.textContent).toBe("Queued (2)");
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  await show({ state: "terminee", name: "Auth", summary: "Fini.", members: [], queue });
  expect(host.querySelector("[data-queue] span")?.textContent).toBe("Not started (2)");
  expect(host.querySelector("[data-queue]")?.textContent).not.toContain("Waiting");
  // Its tasks are the same ones.
  expect(host.querySelector("[data-queue]")?.textContent).toContain("Docs");
});

it("says a stopped or finished agent that reported only by its report: 'stopped' beside 'done' would say it twice", async () => {
  // No terminal on the canvas for these members: their processes are not running, the state "stopped".
  const member = (name: string, report?: { summary: string; status: "termine" | "bloque" | "echec"; at: number }) => ({
    nodeId: name.toLowerCase(), name, task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0, ...(report ? { report } : {}),
  });
  await show({
    state: "en_cours",
    name: "Auth",
    members: [member("Batman", { summary: "ok", status: "termine", at: 1 }), member("Robin", { summary: "stuck", status: "bloque", at: 1 }), member("Alfred", { summary: "no", status: "echec", at: 1 }), member("Cyborg")],
  });
  const row = (name: string) => host.querySelector<HTMLElement>(`[data-member="${name}"]`)!;
  for (const [name, word] of [["Batman", "done"], ["Robin", "blocked"], ["Alfred", "failed"]]) {
    expect(row(name).querySelector("[data-report]")!.textContent).toBe(word);
    expect(row(name).textContent).not.toContain("stopped");
  }
  // Without a report, the state is all its row can say.
  expect(row("Cyborg").textContent).toContain("stopped");
  expect(row("Cyborg").querySelector("[data-report]")).toBeNull();
});

it("shows no runaway time for a mission ended before end times were kept", async () => {
  await show({
    state: "terminee",
    name: "Auth",
    members: [{ nodeId: "batman", name: "Batman", task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0 }],
  });
  expect(host.querySelector('[data-member="Batman"]')?.textContent).not.toContain("/ 20 min");
});

it("shows the team's reports and the summary, and cleans the mission", async () => {
  await show({
    state: "terminee",
    name: "Auth",
    branch: "dummyplane/auth",
    summary: "Tout est fait.",
    members: [{ nodeId: "batman", name: "Batman", task: "Login", budgetMin: 20, linked: true, branch: "dummyplane/auth-batman", worktree: "C:/w", sentAt: 0, report: { summary: "ok", status: "termine", at: 6 * 60_000 }, merged: true }],
  });
  expect(host.querySelector('[data-member="Batman"]')?.textContent).toContain("done · merged");
  expect(host.querySelector('[data-member="Batman"]')?.textContent).toContain("6 / 20 min");
  expect(host.textContent).toContain("Tout est fait.");
  await act(async () => button("Clean up the mission").click());
  expect(cleanMission).toHaveBeenCalledWith("chef");
  expect(toast.success).toHaveBeenCalledWith("Mission Auth cleaned up", { id: "cleaned-Auth", description: "2 worktrees removed" });
});

it("shows the user the branches and worktrees the cleanup kept, and why, until dismissed (#30)", async () => {
  vi.mocked(cleanMission).mockResolvedValueOnce({
    removed: ["auth-batman", "auth", "dummyplane/auth-batman"],
    kept: ["dummyplane/auth (2 commits not on main)"],
    open: [{ name: "Loki", why: "atWork" }],
  });
  await show({ state: "terminee", name: "Auth", summary: "Done.", members: [] });
  await act(async () => button("Clean up the mission").click());
  expect(toast.success).toHaveBeenCalledWith("Mission Auth cleaned up", {
    id: "cleaned-Auth",
    description: "1 kept (2 commits not on main) · 1 agent left open (at work)",
    duration: Infinity,
    closeButton: true, classNames: { description: "line-clamp-none!" },
  });
});

it("shows the sub-tasks an agent finished before taking another (backlog H3)", async () => {
  await show({
    state: "en_cours",
    name: "Auth",
    members: [{ nodeId: "batman", name: "Batman", task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0, done: ["API", "Docs"] }],
  });
  const finished = host.querySelector<HTMLElement>('[data-member="Batman"] [data-finished]')!;
  expect(finished.textContent).toContain("2");
  // In the app's hint, reached by the keyboard too: never a native title beside the "diff" button's hint.
  expect(finished.hasAttribute("title")).toBe(false);
  await act(async () => tabTo(finished));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Already finished: API, Docs");
});

it("shows the mission panel in English", async () => {
  await show({ state: "plan", name: "Auth", router: true, plan: [{ title: "Login", brief: "Do the login", agent: "Batman", budgetMin: 20, level: "faible" }] });
  // The panel is named for screen readers; its status line says where the mission stands, then its name.
  expect(host.querySelector("[data-mission]")!.getAttribute("aria-label")).toBe("Mission · Auth");
  expect(host.querySelector("header")!.textContent).toContain("Plan proposed · waiting for the go-ahead · Auth");
  expect(settingsToggle().textContent).toBe("Settingsup to 4 agents at once");
  // The router is a row of its own, in view, named by its visible label and with its hint.
  expect(routerSwitch()?.getAttribute("aria-checked")).toBe("true");
  expect(host.textContent).toContain("Model router");
  await openSettings();
  expect(host.textContent).toContain("Max active agents");
  expect(host.textContent).toContain("low · Haiku 5.5");
  expect(host.textContent).toContain("0 agents linked");
  expect(button("Start the mission")).toBeDefined();
});

it("leads with the mission's status line: its dot, its state, and how to start it", async () => {
  await show();
  const header = host.querySelector("header")!;
  expect(header.textContent).toContain("Ready for a goal");
  expect(header.querySelector("[data-status]")!.getAttribute("data-status")).toBe("idle");
  // The other way to start, at the end of the line, until a night is set.
  expect(header.contains(button("Overnight run"))).toBe(true);
  await act(async () => root.unmount());
  host.remove();
  await show({ state: "plan", plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }] });
  // The plan waits for the user's go-ahead: the one state that asks for them.
  expect(host.querySelector("header [data-status]")!.getAttribute("data-status")).toBe("waiting");
  await act(async () => root.unmount());
  host.remove();
  await show({ state: "en_cours", error: "git failed", members: [] });
  expect(host.querySelector("header [data-status]")!.getAttribute("data-status")).toBe("error");
  // Its words agree with the red dot: not "In progress" beside it (audit P2 #50), and not "Stopped": nothing ran, the
  // go-ahead did not start it.
  expect(host.querySelector("header")!.textContent).toContain("Not started");
  expect(host.querySelector("header")!.textContent).not.toContain("Stopped on an error");
  expect(host.querySelector("header")!.textContent).not.toContain("In progress");
  expect(host.querySelector("header")!.textContent).not.toContain("Overnight run");
});

it("says on its status line what it waits on, from the source the waiting notice reads: Land and the leftovers ask the user", async () => {
  await show({ state: "en_cours", name: "Auth", members: [], landing: landQuestion });
  // Not "In progress" with the working dot while Land waits for the user's answer.
  expect(dotOf()).toBe("waiting");
  expect(statusText()).toContain("Ready to land on main · waiting for your answer");
  expect(statusText()).not.toContain("In progress");
  expect(host.querySelector("header[data-mission-status]")!.contains(host.querySelector("[data-status-line]"))).toBe(true);
  // Land stays asked once the mission ended: the dot and the words stay.
  await act(async () => setMission("chef", { state: "terminee", summary: "Fini." }));
  expect(dotOf()).toBe("waiting");
  expect(statusText()).toContain("Ready to land on main · waiting for your answer");
  expect(statusText()).not.toContain("Finished");
  // The answer takes the question away, and the status line says where the mission stands again.
  await act(async () => setMission("chef", { landing: undefined }));
  expect(dotOf()).toBe("done");
  expect(statusText()).toContain("Finished");
  expect(statusText()).not.toContain("waiting for your answer");

  await act(async () => root.unmount());
  host.remove();
  await show({ state: "en_cours", name: "Auth", members: [] });
  expect(dotOf()).toBe("working");
  await asksLeftovers();
  expect(dotOf()).toBe("waiting");
  expect(statusText()).toContain("Leftovers to clean up · waiting for your answer");
  expect(statusText()).not.toContain("In progress");
  // Land is asked first when both are: the one question that moves their branch.
  await act(async () => setMission("chef", { landing: landQuestion }));
  expect(statusText()).toContain("Ready to land on main · waiting for your answer");
  expect(statusText()).not.toContain("Leftovers to clean up");
  await act(async () => leftoversStore.setState({ asks: {} }));
  await act(async () => setMission("chef", { landing: undefined }));
  expect(dotOf()).toBe("working");
  expect(statusText()).toContain("In progress");
});

it("reads Ready for a goal only in redaction, when no decision stands, and never sends the person to a terminal", async () => {
  await show({ state: "redaction", members: [] });
  expect(statusText()).toContain("Ready for a goal");
  expect(statusText()).not.toContain("write it above");
  await asksLeftovers();
  // A question stands: the user answers it first, and the line says so.
  expect(statusText()).toContain("Leftovers to clean up · waiting for your answer");
  expect(statusText()).not.toContain("Ready for a goal");
  await act(async () => leftoversStore.setState({ asks: {} }));
  expect(statusText()).toContain("Ready for a goal");
  for (const mission of [
    { state: "plan" as const, plan: planOf65 },
    { state: "en_cours" as const, members: [] },
    { state: "terminee" as const, summary: "Fini.", members: [] },
  ]) {
    await act(async () => root.unmount());
    host.remove();
    nodesStore.setState({ nodes: {} });
    await show(mission);
    expect(statusText()).not.toContain("Ready for a goal");
  }
});

it("states the plan's total on its status line, the night's time away with it: the foot's row holds the go-ahead alone", async () => {
  await show({ state: "plan", name: "Auth", plan: planOf65 });
  expect(statusText()).toContain("Plan proposed · waiting for the go-ahead · Auth · 65 agent minutes");
  expect(foot().textContent).not.toContain("agent minutes");
  expect(labelsIn(host.querySelector("[data-mission-actions]")!)).toEqual(["Discard", "Start the mission"]);
  expect(host.querySelector("[data-mission-actions]")!.textContent).toBe("To change the plan, tell the Fleet what you wantDiscardStart the mission");
  // The team forming: the same fact, the go-ahead disabled.
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  await show({ state: "lancement", name: "Auth", plan: planOf65 });
  expect(statusText()).toContain("65 agent minutes");
  expect(host.querySelector("[data-mission-actions]")!.textContent).toBe("Starting…");
  // A night adds the time it is away.
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  await show({ state: "plan", name: "Auth", plan: planOf65, overnight: true, budgetMin: 480 });
  expect(statusText()).toContain("65 agent minutes · 480 min away");
  // Once it runs, the plan's total is not a fact of the line any more.
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  await show({ state: "en_cours", name: "Auth", plan: planOf65, members: [] });
  expect(statusText()).not.toContain("agent minutes");
});

it("points a launch refused for an earlier mission's folder at Clean up leftovers, which asks its question", async () => {
  const error = "The folder C:/code/acme.worktrees/auth-superman already exists.";
  await show({ state: "plan", name: "Auth", plan: planOf65, error });
  const problem = foot().querySelector<HTMLElement>('[role="alert"][data-problem="error"]')!;
  expect([...problem.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["The mission did not start", "A folder or branch from an earlier mission is in the way", error]);
  await act(async () => [...problem.querySelectorAll("button")].find((b) => b.textContent === "Clean up leftovers")!.click());
  expect(askLeftovers).toHaveBeenCalledWith("chef");
});

it("offers no clean-up for a launch refused for another reason", async () => {
  await show({ state: "plan", name: "Auth", plan: planOf65, error: "claude could not be started" });
  expect(foot().querySelector('[data-problem="error"] button')).toBeNull();
});

it("says a launch the Fleet refused in the foot, above Launch: what failed, what to do, the reason; the status line says Not started", async () => {
  const error = "git worktree add failed: the branch dummyplane/auth exists";
  await show({ state: "plan", name: "Auth", plan: planOf65, error });
  expect(dotOf()).toBe("error");
  expect(statusText()).toContain("Not started · Auth · 65 agent minutes");
  expect(statusText()).not.toContain("Stopped on an error");
  // The whole reason stays the status word's own title.
  expect(host.querySelector("header [data-status-line] span[title]")?.getAttribute("title")).toBe(error);
  // An alert in the foot, as every problem of the app: its title, the next step, the reason as its detail.
  const problem = foot().querySelector<HTMLElement>('[role="alert"][data-problem="error"]')!;
  expect(problem).not.toBeNull();
  const lines = [...problem.querySelectorAll("p")].map((p) => p.textContent);
  expect(lines).toEqual(["The mission did not start", "The Fleet was told why: start again once it is fixed, or ask it for another plan", error]);
  // Not a paragraph under the plan any more, out of view in the scrolling body.
  const body = host.querySelector("[data-mission-body]")!;
  expect(body.querySelector('[role="alert"]')).toBeNull();
  expect(body.textContent).not.toContain(error);
  // Above Launch, which stays to try again.
  const actions = host.querySelector("[data-mission-actions]")!;
  expect(problem.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(button("Start the mission").disabled).toBe(false);
  expect(planOf65.every((task) => body.textContent?.includes(task.title))).toBe(true);
});

it("shows no problem in the foot when nothing was refused", async () => {
  await show({ state: "plan", name: "Auth", plan: planOf65 });
  expect(foot().querySelector("[data-problem]")).toBeNull();
  expect(dotOf()).toBe("waiting");
  expect(statusText()).not.toContain("Not started");
});

it("folds its settings into one line of their values, so the terminal keeps its height", async () => {
  await show();
  expect(settingsToggle().getAttribute("aria-expanded")).toBe("false");
  expect(settingsToggle().textContent).toBe("Settingsup to 4 agents at once");
  expect(maxAgents()).toBeNull();
  await openSettings();
  expect(settingsToggle().getAttribute("aria-expanded")).toBe("true");
  const grid = document.getElementById(settingsToggle().getAttribute("aria-controls")!)!;
  expect(maxAgents(grid)).not.toBeNull();
  await act(async () => type(maxAgents(grid)!, "6"));
  expect(settingsToggle().textContent).toBe("Settingsup to 6 agents at once");
});

it("keeps the keys typed in the mission from the canvas: Backspace there would delete the node", async () => {
  await show();
  await openSettings();
  const seen = vi.fn();
  host.addEventListener("keydown", seen);
  const targets = [maxAgents()!, settingsToggle(), host.querySelector<HTMLElement>("[data-link-toggle]")!];
  for (const target of targets) {
    await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })));
  }
  expect(seen).not.toHaveBeenCalled();
});

it("shows the team and the cleanup in English", async () => {
  await show({
    state: "terminee",
    name: "Auth",
    summary: "All done.",
    members: [{ nodeId: "batman", name: "Batman", task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0, report: { summary: "ok", status: "termine", at: 6 * 60_000 }, merged: true }],
  });
  expect(host.querySelector('[data-member="Batman"]')?.textContent).toContain("done · merged");
  expect(host.querySelector('[data-member="Batman"]')?.textContent).toContain("6 / 20 min");
  await act(async () => button("Clean up the mission").click());
  expect(toast.success).toHaveBeenCalledWith("Mission Auth cleaned up", { id: "cleaned-Auth", description: "2 worktrees removed" });
});

it("asks the user to land where they watch the mission: only their click answers", async () => {
  const landing = { target: "main", branch: "dummyplane/auth", tip: "abc", commits: ["a1b2c3d API", "9f8e7d6 Login"], count: 12, fastForward: false, at: 7 };
  await show({ state: "terminee", name: "Auth", summary: "Fini.", members: [], landing });
  const prompt = host.querySelector("[data-mission-land]")!;
  expect(prompt.textContent).toContain("Land the mission on main?");
  expect(prompt.textContent).toContain("main gets 12 commits of dummyplane/auth, by fast-forward. Nothing is pushed.");
  expect(prompt.textContent).toContain("a1b2c3d API");
  expect(prompt.textContent).toContain("+10 more");
  expect(prompt.textContent).toContain("main moved since the mission started");
  // Out of the scrolling body, as the other actions.
  expect(host.querySelector("[data-mission-body]")!.contains(prompt)).toBe(false);
  expect(answerLand).not.toHaveBeenCalled();
  await act(async () => button("Not now").click());
  expect(answerLand).toHaveBeenCalledWith("chef", 7, false);
  await act(async () => button("Land").click());
  expect(answerLand).toHaveBeenCalledWith("chef", 7, true);
});

describe("the go-ahead's board", () => {
  const plan = [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }];
  const pick = () => host.querySelector<HTMLElement>("[data-mission-board]");

  afterEach(() => {
    vi.mocked(boardChoices).mockReturnValue([{ id: NEW_BOARD, title: "New board" }]);
    vi.mocked(chosenBoard).mockReturnValue(NEW_BOARD);
  });

  it("asks which board the mission runs on, the wired board chosen first, in the foot with the go-ahead", async () => {
    vi.mocked(boardChoices).mockReturnValue([{ id: "b1", title: "Sprint" }, { id: NEW_BOARD, title: "New board" }]);
    vi.mocked(chosenBoard).mockReturnValue("b1");
    await show({ state: "plan", name: "Auth", plan });
    expect(pick()?.getAttribute("aria-label")).toBe("Run on board");
    expect(pick()?.textContent).toContain("Run on board");
    // The default is the choice made: the board wired to the Fleet, shown on the picker.
    expect(pick()!.querySelector("button[role=combobox]")?.textContent).toBe("Sprint");
    // In the foot, before the go-ahead's own row, out of the scrolling body.
    expect(foot().contains(pick())).toBe(true);
    expect(pick()!.compareDocumentPosition(button("Start the mission")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(setMissionBoard).not.toHaveBeenCalled();
  });

  it("hides when there is nothing to choose: a Fleet with no board of the kind makes its own", async () => {
    await show({ state: "plan", name: "Auth", plan });
    expect(vi.mocked(boardChoices)).toHaveBeenCalled();
    expect(pick()).toBeNull();
    expect(button("Start the mission")).toBeDefined();
  });

  it("stands only before the go-ahead: not while the team forms, not on a mission under way", async () => {
    vi.mocked(boardChoices).mockReturnValue([{ id: "b1", title: "Sprint" }, { id: NEW_BOARD, title: "New board" }]);
    vi.mocked(chosenBoard).mockReturnValue("b1");
    await show({ state: "lancement", name: "Auth", plan });
    expect(pick()).toBeNull();
    await act(async () => setMission("chef", { state: "en_cours", members: [] }));
    expect(pick()).toBeNull();
  });
});

describe("the panel's reading levels", () => {
  const plan = [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }, { title: "API", brief: "Fais l'API", agent: "Robin", budgetMin: 45 }];
  const heading = () => [...host.querySelectorAll("h3")].find((h) => h.textContent?.startsWith("Plan"))!;

  it("puts the plan under its heading above the rows that set the team up, which stay folded below it", async () => {
    await show({ state: "plan", name: "Auth", task: "Ajoute l'authentification", plan });
    expect(heading().textContent).toBe("Plan2 tasks");
    const body = host.querySelector("[data-mission-body]")!;
    const rows = [...body.querySelectorAll("div")].find((row) => row.textContent?.includes("agents linked"))!;
    // The plan comes first in the body: its heading, then its tasks, then the team's rows.
    expect(heading().compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelector('[data-mission-body] section[aria-labelledby]')?.contains(rows)).toBe(false);
    expect(body.textContent?.indexOf("Login")).toBeLessThan(body.textContent?.indexOf("Model router") ?? -1);
  });

  it("has no plan heading before there is a plan, and its rows stand alone", async () => {
    await show({ state: "redaction" });
    expect(heading()).toBeUndefined();
    expect(routerSwitch()).not.toBeNull();
  });

  it("reads the state word at the UI step in medium, its facts at the panel's own 12 px", async () => {
    await show({ state: "plan", name: "Auth", plan });
    const label = host.querySelector("header [data-status-line] > span > span")!;
    expect(label.textContent).toBe("Plan proposed · waiting for the go-ahead");
    expect(label.className).toContain("text-(length:--text-ui)");
    expect(label.className).toContain("font-medium");
    expect(label.className).toContain("text-dp-text");
    // The facts stand at the line's own size: 12 px at rest, the chrome's rendered floor when the canvas is zoomed out (dp-chrome-text).
    expect(host.querySelector("header [data-status-line]")!.className).toContain("dp-chrome-text");
  });

  it("reads each question's title at the same step: Land, the changes, the leftovers", async () => {
    await show({ state: "terminee", name: "Auth", summary: "Fini.", members: [], landing: landQuestion });
    const title = (selector: string) => host.querySelector(`${selector} > p`)!.className;
    for (const part of ["text-(length:--text-ui)", "font-medium", "text-dp-text"]) expect(title("[data-mission-land]")).toContain(part);
    await asksLeftovers();
    for (const part of ["text-(length:--text-ui)", "font-medium", "text-dp-text"]) expect(title("[data-mission-leftovers]")).toContain(part);
    await act(async () => leftoversStore.setState({ asks: {} }));
  });
});

it("says the header's word on a Fleet that cannot start, and no longer tells it to write in a terminal it has not", async () => {
  await show({ state: "redaction" });
  expect(statusText()).toContain("Ready for a goal");
  await act(async () => terminalStatusStore.getState().set("chef", { state: "error", message: "no tools", kind: "toolsUnavailable" }));
  expect(statusText()).toContain("Tools unavailable");
  expect(statusText()).not.toContain("write it above");
  expect(dotOf()).toBe("error");
  // Started again: the foot says what it did before.
  await act(async () => terminalStatusStore.getState().set("chef", { state: "running" }));
  expect(statusText()).toContain("Ready for a goal");
  // A mission under way is the panel's own word, whatever the terminal says.
  await act(async () => terminalStatusStore.getState().set("chef", { state: "error", message: "no tools", kind: "toolsUnavailable" }));
  await act(async () => setMission("chef", { state: "en_cours", name: "Auth", members: [] }));
  expect(statusText()).toContain("In progress");
  terminalStatusStore.getState().remove("chef");
});

it("offers nothing to set up on a Fleet that cannot start: no Overnight run, no Link, no router, no settings", async () => {
  await show({ state: "redaction" });
  expect(button("Overnight run")).toBeDefined();
  expect(host.textContent).toContain("agents linked");
  await act(async () => terminalStatusStore.getState().set("chef", { state: "error", message: "no tools", kind: "toolsUnavailable" }));
  expect(button("Overnight run")).toBeUndefined();
  expect(host.textContent).not.toContain("agents linked");
  expect(routerSwitch()).toBeNull();
  expect(host.querySelector("[data-mission-body] button[aria-expanded]")).toBeNull();
  await act(async () => terminalStatusStore.getState().set("chef", { state: "running" }));
  expect(button("Overnight run")).toBeDefined();
  terminalStatusStore.getState().remove("chef");
});

describe("a Land refused", () => {  const refusal: LandRefusal = { kind: "dirty", request: landQuestion, worktree: "C:/w/auth", files: "src/a.ts, package.json" };
  const refuse = (over: Partial<LandRefusal> = {}) => act(async () => refusedStore.setState({ refused: { chef: { ...refusal, ...over } } }));
  const mission: Partial<Mission> = { state: "en_cours", name: "Auth", project: "C:/p", worktree: "C:/w/auth", members: [] };
  const problem = () => foot().querySelector<HTMLElement>("[data-problem]");
  afterEach(async () => {
    await act(async () => refusedStore.setState({ refused: {} }));
  });

  it("stays in the foot with why, the files and Land again, and the status line says Not landed", async () => {
    await show(mission);
    await refuse();
    expect(problem()?.getAttribute("data-problem")).toBe("warning");
    expect(problem()?.textContent).toContain("Not landed: main has uncommitted changes");
    expect(problem()?.textContent).toContain("Commit or set aside src/a.ts, package.json, then land again.");
    expect(statusText()).toContain("Not landed");
    expect(statusText()).not.toContain("In progress");
    expect(dotOf()).toBe("waiting");
    await act(async () => button("Land again").click());
    expect(landAgain).toHaveBeenCalledWith("chef");
  });

  it("offers no Land again on a conflict, which an agent resolves, and shows git's own line on a failure", async () => {
    await show(mission);
    await refuse({ kind: "conflict", files: "src/a.ts" });
    expect(problem()?.textContent).toContain("Not landed: main moved and conflicts");
    expect(labelsIn(problem()!)).toEqual([]);
    expect(dotOf()).toBe("error");
    await refuse({ kind: "failed", files: undefined, error: "The branch main no longer exists." });
    expect(problem()?.textContent).toContain("Could not land the mission");
    expect(problem()?.textContent).toContain("The branch main no longer exists.");
    expect(labelsIn(problem()!)).toEqual(["Land again"]);
  });

  it("gives way to a new question, and says nothing of another mission", async () => {
    await show({ ...mission, landing: landQuestion });
    await refuse();
    expect(problem()).toBeNull();
    expect(statusText()).toContain("Ready to land on main");
    await act(async () => nodesStore.getState().update("chef", { mission: { ...NEW_MISSION, ...mission, worktree: "C:/w/next" } }));
    expect(problem()).toBeNull();
    expect(statusText()).toContain("In progress");
  });
});

it("keeps the go-ahead and cleanup buttons outside the scrolling body", async () => {
  await show({ state: "plan", name: "Auth", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }] });
  const body = host.querySelector("[data-mission-body]")!;
  expect(body.className).toContain("overflow-y-auto");
  expect(body.className).toContain("min-h-0");
  const launch = button("Start the mission");
  expect(body.contains(launch)).toBe(false);
  expect(launch.closest("[data-mission-actions]")?.className).toContain("shrink-0");
  expect(host.querySelector("[data-mission]")?.className).not.toContain("overflow-y-auto");
});

it("keeps the cleanup button outside the scrolling body once the mission is over", async () => {
  await show({ state: "terminee", name: "Auth", summary: "Fini.", members: [] });
  const body = host.querySelector("[data-mission-body]")!;
  expect(body.textContent).toContain("Fini.");
  expect(body.contains(button("Clean up the mission"))).toBe(false);
});

it("names the team size by its visible label, the long phrasing in its hint (WCAG 2.5.3, audit P2 #18)", async () => {
  await show();
  await openSettings();
  const field = maxAgents()!;
  expect(field.hasAttribute("aria-label")).toBe(false);
  expect(field.labels?.[0]?.textContent).toBe("Max active agents");
});

it("gives an agent's report summary in the app's hint, reached by the keyboard too (audit P2 #17)", async () => {
  await show({
    state: "en_cours",
    name: "Auth",
    members: [{ nodeId: "batman", name: "Batman", task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0, report: { summary: "Blocked on the API key", status: "bloque", at: 0 } }],
  });
  const word = host.querySelector<HTMLElement>('[data-member="Batman"] [data-report]')!;
  expect(word.textContent).toBe("blocked");
  expect(word.hasAttribute("title")).toBe(false);
  expect(word.tabIndex).toBe(0);
  await act(async () => tabTo(word));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Blocked on the API key");
});

it("says one word for a member at rest: its report's when it reported, Ready when it did not; Blocked waits (wait tone), only Failed is red", async () => {
  const ids = ["batman", "robin", "alfred", "cyborg"];
  for (const id of ids) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name: id, agent: "claude", cwd: "C:/p", shell: "default", command: "" } });
  }
  terminalStatusStore.setState({ statuses: Object.fromEntries(ids.map((id) => [id, { state: "running" }])) } as never);
  agentActivityStore.setState({ activities: Object.fromEntries(ids.map((id) => [id, { activity: "idle", since: 0 }])) });
  const member = (nodeId: string, name: string, status?: "termine" | "bloque" | "echec") => ({
    nodeId, name, task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0,
    ...(status ? { report: { summary: "", status, at: 0 } } : {}),
  });
  await show({ state: "en_cours", name: "Auth", members: [member("batman", "Batman", "termine"), member("robin", "Robin", "bloque"), member("alfred", "Alfred", "echec"), member("cyborg", "Cyborg")] });
  const row = (name: string) => host.querySelector<HTMLElement>(`[data-member="${name}"]`)!;
  const report = (name: string) => row(name).querySelector<HTMLElement>("[data-report]")!;
  // A reported member at rest is its report, once: never "ready" beside it, never "idle".
  expect(report("Batman").textContent).toBe("done");
  expect(report("Robin").textContent).toBe("blocked");
  expect(report("Alfred").textContent).toBe("failed");
  for (const name of ["Batman", "Robin", "Alfred"]) expect(row(name).textContent).not.toMatch(/ready|idle/);
  expect(row("Cyborg").textContent).toContain("ready");
  expect(row("Cyborg").textContent).not.toContain("idle");
  expect(report("Batman").className).toContain("text-dp-text");
  expect(report("Robin").className).toContain("text-dp-wait");
  expect(report("Robin").className).not.toContain("danger");
  expect(report("Alfred").className).toContain("text-dp-danger");
  // Each row leads with the agent's status dot, the one its terminal's header shows, and it says what the row's word
  // says: done, blocked (the wait dot), failed (the square), and at rest without a report, the ring.
  const dot = (name: string) => row(name).querySelector("[data-status]")?.getAttribute("data-status");
  expect(["Batman", "Robin", "Alfred", "Cyborg"].map(dot)).toEqual(["done", "waiting", "error", "idle"]);
  // At work again, it says Working, whatever it reported before, and its dot is the solid one.
  await act(async () => agentActivityStore.setState({ activities: { batman: { activity: "working", since: 0 } } }));
  expect(row("Batman").textContent).toContain("working");
  expect(row("Batman").querySelector("[data-status]")?.getAttribute("data-status")).toBe("working");
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
});

it("asks a blocked member's question as a decision in the foot, and its first line on its row (audit 3 F-66)", async () => {
  const ids = ["batman", "robin"];
  for (const id of ids) {
    await nodesStore.getState().create(id, {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: id, name: id, agent: "claude", cwd: "C:/p", shell: "default", command: "", ...(id === "robin" ? { lastReport: { status: "blocked" as const, summary: "No coupon codes in the test data.\n\nWhich codes should the tests use?" } } : {}) },
    });
  }
  terminalStatusStore.setState({ statuses: Object.fromEntries(ids.map((id) => [id, { state: "running" }])) } as never);
  agentActivityStore.setState({ activities: Object.fromEntries(ids.map((id) => [id, { activity: "idle", since: 0 }])) });
  const member = (nodeId: string, name: string, report?: { summary: string; status: "termine" | "bloque" }) => ({
    nodeId, name, task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0, ...(report ? { report: { ...report, at: 0 } } : {}),
  });
  const asked = { summary: "No coupon codes in the test data.\n\nWhich codes should the tests use?", status: "bloque" as const };
  await show({ state: "en_cours", name: "Auth", members: [member("batman", "Batman", { summary: "ok", status: "termine" }), member("robin", "Robin", asked)] });
  // The foot asks it in the shape of the others: its title, the agent's own words, Show at the right end.
  const ask = foot().querySelector<HTMLElement>('[data-mission-blocked="Robin"]')!;
  expect(ask.querySelector("p")?.textContent).toBe("Robin is blocked");
  expect(ask.querySelector("[data-blocked-question]")?.textContent).toContain("Which codes should the tests use?");
  // The question's sentence reads at the UI step (13 px) like its title, not at the small print's 12 (audit 3 F-34).
  expect(ask.querySelector("[data-blocked-question] .text-\\(length\\:--text-ui\\)")).not.toBeNull();
  expect(foot().querySelector('[data-mission-blocked="Batman"]')).toBeNull();
  // Its row says the first line, not behind a hover; the report word keeps the whole summary in its hint.
  expect(host.querySelector('[data-member="Robin"] [data-member-asks]')?.textContent).toBe("No coupon codes in the test data.");
  expect(host.querySelector('[data-member="Batman"] [data-member-asks]')).toBeNull();
  await act(async () => button("Show Robin").click());
  expect(focusNode).toHaveBeenCalledWith("robin");
  // The person answered it (new work clears its report): nothing is asked any more.
  await act(async () => nodesStore.getState().update("robin", { lastReport: undefined }));
  expect(foot().querySelector("[data-mission-blocked]")).toBeNull();
  expect(host.querySelector("[data-member-asks]")).toBeNull();
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
});

it("keeps the team in fixed columns: the state word stands in its own cell right after the name, the steps and the model after the task, counted and named (audit 3 F-17)", async () => {
  const ids = ["batman", "robin"];
  for (const id of ids) {
    await nodesStore.getState().create(id, {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: id, name: id, agent: "claude", cwd: "C:/p", shell: "default", command: "", ...(id === "batman" ? { steps: [{ title: "Plan", state: "fait" as const }, { title: "Code", state: "fait" as const }, { title: "Test", state: "en_cours" as const }, { title: "Ship", state: "a_venir" as const }] } : {}) },
    });
  }
  terminalStatusStore.setState({ statuses: Object.fromEntries(ids.map((id) => [id, { state: "running" }])) } as never);
  agentActivityStore.setState({ activities: { batman: { activity: "working", since: 0 }, robin: { activity: "waiting", since: 0 } } });
  const member = (nodeId: string, name: string, model?: string) => ({ nodeId, name, task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0, ...(model ? { model } : {}) });
  await show({ state: "en_cours", name: "Auth", members: [member("batman", "Batman", "claude-sonnet-5-6"), member("robin", "Robin")] });
  const rows = [...host.querySelectorAll<HTMLElement>("[data-member]")];
  // Every row has the same cells, in the same order: the state word is the same child on each, never after a variable run of facts,
  // and nothing that grows with a figure (the steps, the model, the time, a "66 / 25 min over") stands left of it, so it keeps its place from one look to the next.
  const cells = (row: HTMLElement) => [...row.children].filter((c) => !c.hasAttribute("data-member-asks"));
  expect(rows.map((row) => cells(row).length)).toEqual([cells(rows[0]).length, cells(rows[0]).length]);
  expect(rows.map((row) => cells(row).findIndex((c) => c.hasAttribute("data-member-state")))).toEqual([2, 2]);
  expect(rows.map((row) => cells(row).findIndex((c) => c.hasAttribute("data-member-model")))).toEqual([5, 5]);
  expect(rows.map((row) => row.querySelector("[data-member-state]")!.textContent)).toEqual(["working", "waiting"]);
  // Fractions are named and spaced, never bare and side by side.
  expect(rows[0].textContent).toContain("2 / 4 steps");
  expect(rows[0].textContent).not.toContain("2/4");
  expect(rows[0].textContent).toMatch(/\d+ \/ 20 min/);
  expect(host.querySelector("[data-mission-body] ul")!.className).toContain("grid-cols-");
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
});

it("names a Codex team's model on each row, 'Codex default' when none is mapped, and greys the router that routes nothing (audit 3 F-9)", async () => {
  const ids = ["batman", "robin"];
  for (const id of ids) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name: id, agent: "codex", cwd: "C:/p", shell: "default", command: "" } });
  }
  terminalStatusStore.setState({ statuses: Object.fromEntries(ids.map((id) => [id, { state: "running" }])) } as never);
  agentActivityStore.setState({ activities: Object.fromEntries(ids.map((id) => [id, { activity: "idle", since: 0 }])) });
  const member = (nodeId: string, name: string, model?: string) => ({ nodeId, name, task: "Login", budgetMin: 20, linked: true, branch: "b", worktree: "C:/w", sentAt: 0, ...(model ? { model } : {}) });
  await show({ state: "en_cours", name: "Auth", members: [member("batman", "Batman", "gpt-5.5-codex"), member("robin", "Robin")] }, "codex");
  const model = (name: string) => host.querySelector(`[data-member="${name}"] [data-member-model]`)!.textContent;
  expect([model("Batman"), model("Robin")]).toEqual(["gpt-5.5-codex", "Codex default"]);
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
});

it("greys the model router of a Codex team with no model mapped, 'Map Codex models in Settings' beside it; mapped, it is the switch as before", async () => {
  modelRouterStore.setState({ on: true, levels: {} });
  await show({ state: "redaction" }, "codex");
  const unmapped = host.querySelector("[data-router-unmapped]")!;
  expect(unmapped.querySelector('[role="switch"]')!.hasAttribute("disabled")).toBe(true);
  expect(unmapped.textContent).toContain("Map Codex models in Settings");
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  modelRouterStore.setState({ on: true, levels: readLadders({ codex: { faible: "gpt-5.5-mini" } }) });
  await show({ state: "redaction" }, "codex");
  expect(host.querySelector("[data-router-unmapped]")).toBeNull();
  expect(routerSwitch()!.hasAttribute("disabled")).toBe(false);
  modelRouterStore.setState({ on: true, levels: {} });
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  // A Claude team always routes: its switch is never greyed.
  await show({ state: "redaction" });
  expect(host.querySelector("[data-router-unmapped]")).toBeNull();
});

it("draws the fleet's summary: Markdown as Markdown, OpenUI Lang through the library", async () => {
  await show({ state: "terminee", summary: "All **done**.", members: [] });
  expect(host.querySelector("strong")?.textContent).toBe("done");
  act(() => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  const ui = 'root = Stack([Table(["Task", "State"], [["Login", "done"]])])';
  await show({ state: "terminee", summary: "| Task | State |", summaryUi: ui, members: [] });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect([...host.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["Login", "done"]);
  expect(host.textContent).not.toContain("root =");
});

it("draws each agent's summary in the morning report, whole, in a bounded scroller", async () => {
  await show({
    state: "terminee", overnight: true, budgetMin: 480, startedAt: 0, endedAt: 60 * 60_000, summary: "Night done",
    members: [{ nodeId: "a", name: "Batman", task: "Login", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 0, merged: true, report: { summary: "Login **done**\n- tests green\n- docs", status: "termine", at: 10 * 60_000 } }],
  });
  const summary = host.querySelector<HTMLElement>("[data-morning-summary]")!;
  expect(summary.className).toContain("overflow-y-auto");
  expect(summary.querySelector("strong")?.textContent).toBe("done");
  expect(summary.querySelectorAll("li")).toHaveLength(2);
});

it("says who runs a mission its Manager runs, the Manager and the board a click away", async () => {
  await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: { title: "Manager", name: "Manager", agent: "claude", cwd: "C:/p", shell: "default", command: "", role: "manager", fleet: "chef" } });
  await nodesStore.getState().create("board", { workspaceId: "w1", kind: "kanban", payload: { columns: [], cards: {} } });
  await show({ state: "en_cours", manager: "boss", board: "board", members: [{ nodeId: "robin", name: "Robin", task: "Login", budgetMin: 20, linked: false, branch: "b", worktree: "w", sentAt: 1 }] });
  const line = host.querySelector("[data-run-by]")!;
  expect(line.textContent).toContain("Run by Manager");
  // Who does what: each agent's row names its task.
  expect(host.querySelector('[data-member="Robin"]')?.textContent).toContain("Login");
  await act(async () => button("Manager").click());
  expect(focusNode).toHaveBeenCalledWith("boss");
  await act(async () => button("Board").click());
  expect(focusNode).toHaveBeenLastCalledWith("board");
});

it("says nothing of a Manager for a mission run the old way", async () => {
  await show({ state: "en_cours", frameId: "f1", members: [] });
  expect(host.querySelector("[data-run-by]")).toBeNull();
});

/** The app's confirm dialog beside the panel, as App mounts it. */
async function showDialog() {
  const box = document.createElement("div");
  document.body.append(box);
  dialogRoot = createRoot(box);
  const mounted = dialogRoot;
  await act(async () => mounted.render(<ConfirmDialog />));
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const dialogButton = (label: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label)!;
const stopButton = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Stop the mission") ?? null;

it("offers to stop the mission only while it runs, where the cleanup stands once it is over", async () => {
  const states: Partial<Mission>[] = [
    {},
    { state: "plan", plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }] },
    { state: "lancement", plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }] },
    { state: "terminee", summary: "Fini.", members: [] },
  ];
  for (const mission of states) {
    await show(mission);
    expect(stopButton()).toBeNull();
    await act(async () => root.unmount());
    host.remove();
  }
  await show({ state: "en_cours", name: "Auth", members: [] });
  const stop = stopButton()!;
  expect(stop).not.toBeNull();
  // In the actions' footer, outside the scrolling body, as the go-ahead and the cleanup.
  expect(host.querySelector("[data-mission-body]")!.contains(stop)).toBe(false);
  expect(stop.closest("[data-mission-actions]")?.className).toContain("shrink-0");
  expect(host.textContent).not.toContain("Clean up the mission");
});

it("stops the mission once the user says yes, as the Fleet's stop_mission does: the Manager and the Fleet told", async () => {
  vi.mocked(notify).mockClear();
  await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: { title: "Manager", name: "Manager", agent: "claude", cwd: "C:/p", shell: "default", command: "", role: "manager", fleet: "chef" } });
  await show({ state: "en_cours", name: "Auth", manager: "boss", members: [] });
  await showDialog();
  await act(async () => stopButton()!.click());
  // It asks first, saying what stopping does and what stays.
  expect(dialog()?.textContent).toContain("Stop the mission “Auth”?");
  expect(dialog()?.textContent).toContain("Its agents close; the Manager, branches and worktrees stay. Clean up later to remove merged worktrees.");
  expect(missionOf(nodesStore.getState().nodes.chef)?.state).toBe("en_cours");
  await act(async () => dialogButton("Stop the mission").click());
  expect(dialog()).toBeNull();
  expect(missionOf(nodesStore.getState().nodes.chef)).toMatchObject({ state: "terminee", summary: "Stopped by the user.", stopped: "user" });
  expect(vi.mocked(notify).mock.calls).toEqual([
    ["boss", "The user stopped the mission from the Fleet's panel."],
    ["chef", expect.stringContaining("The user stopped the mission from your panel.")],
  ]);
  // Its cleanup is there as after any mission.
  expect(stopButton()).toBeNull();
  expect(host.textContent).toContain("Stopped by the user.");
  // Not "Finished": the user stopped it, and the status line says so, the dot at rest.
  expect(statusText()).toContain("Stopped");
  expect(statusText()).not.toContain("Finished");
  expect(dotOf()).toBe("stopped");
  await act(async () => button("Clean up the mission").click());
  expect(cleanMission).toHaveBeenCalledWith("chef");
});

it("reads Stopped for a mission the Fleet stopped too, Finished only for one that finished, and records who stopped it", async () => {
  vi.mocked(notify).mockClear();
  const queue = [{ title: "Docs", brief: "b", budgetMin: 10 }];
  await show({ state: "en_cours", name: "Auth", members: [], queue });
  expect(missionOf(nodesStore.getState().nodes.chef)).not.toHaveProperty("stopped");
  await act(async () => void stopMission("chef", { by: "fleet", reason: "The user wants to stop here." }));
  expect(missionOf(nodesStore.getState().nodes.chef)).toMatchObject({ state: "terminee", stopped: "fleet" });
  expect(dotOf()).toBe("stopped");
  expect(statusText()).toContain("Stopped · Auth");
  expect(statusText()).not.toContain("Finished");
  // Its waiting task will never be taken: the queue says so.
  expect(host.querySelector("[data-queue] span")?.textContent).toBe("Not started (1)");
  // Stopping a mission that is not running does nothing: no one is recorded as its stopper.
  expect(stopMission("chef", { by: "user" })).toBe(false);
  expect(missionOf(nodesStore.getState().nodes.chef)?.stopped).toBe("fleet");
  await act(async () => root.unmount());
  host.remove();
  nodesStore.setState({ nodes: {} });
  // A mission that finished by itself is no stopped one.
  await show({ state: "terminee", name: "Auth", summary: "Fini.", members: [] });
  expect(dotOf()).toBe("done");
  expect(statusText()).toContain("Finished");
  expect(statusText()).not.toContain("Stopped");
});

it("leaves the mission running when the user cancels, and names no Manager for a mission run the old way", async () => {
  vi.mocked(notify).mockClear();
  await show({ state: "en_cours", name: "Auth", frameId: "f1", members: [] });
  await showDialog();
  await act(async () => stopButton()!.click());
  expect(dialog()?.textContent).not.toContain("Manager");
  await act(async () => dialogButton("Cancel").click());
  expect(dialog()).toBeNull();
  const mission = missionOf(nodesStore.getState().nodes.chef);
  expect(mission?.state).toBe("en_cours");
  expect(mission?.summary).toBeUndefined();
  expect(notify).not.toHaveBeenCalled();
  expect(stopButton()).not.toBeNull();
});

const proposed = {
  task: "The user wants the tests planned too",
  tasks: [
    { title: "Tests", brief: "Cover the API", budgetMin: 15, waitsFor: ["API"] },
    { title: "API", brief: "Do the API v2", budgetMin: 45 },
  ],
  drop: ["Docs"],
};
const waiting = [
  { title: "API", brief: "Do the API", budgetMin: 30 },
  { title: "Docs", brief: "Write the docs", budgetMin: 10 },
];

it("shows the Fleet's proposed changes to the waiting tasks with what they add, edit and drop, and the queue as it stands", async () => {
  await show({ state: "en_cours", name: "Auth", members: [], queue: waiting, amendment: proposed });
  const view = host.querySelector("[data-amendment]")!;
  expect(view.textContent).toContain("The user wants the tests planned too");
  expect(view.querySelector('[data-amendment-group="added"]')?.textContent).toContain("Added (1)Tests");
  expect(view.querySelector('[data-amendment-group="added"]')?.textContent).toContain("waits for API");
  expect(view.querySelector('[data-amendment-group="edited"]')?.textContent).toContain("Do the API v2");
  expect(view.querySelector('[data-amendment-group="dropped"]')?.textContent).toContain("Docs");
  // Nothing changed before the user says so; the status line asks for them as a plan does.
  expect(missionOf(nodesStore.getState().nodes.chef)?.queue).toEqual(waiting);
  expect(host.textContent).toContain("Changes proposed · waiting for the go-ahead");
  expect(dotOf()).toBe("waiting");
  // The go-ahead and the refusal stand in the foot, outside the scrolling body, in the question's own prompt: not in
  // the mission's row, which holds Stop alone.
  const apply = button("Apply the changes");
  expect(host.querySelector("[data-mission-body]")!.contains(apply)).toBe(false);
  expect(foot().contains(apply)).toBe(true);
  expect(apply.closest("[data-mission-amendment]")).toBe(button("Decline").closest("[data-mission-amendment]"));
  expect(apply.closest("[data-mission-actions]")).toBeNull();
  expect(labelsIn(stopButton()!.closest("[data-mission-actions]")!)).toEqual(["Stop the mission"]);
  // What each does is in the app's hint, which the keyboard reaches too: no native title.
  expect(apply.hasAttribute("title")).toBe(false);
  expect(button("Decline")!.hasAttribute("title")).toBe(false);
  await act(async () => tabTo(apply));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Change the waiting tasks as proposed. The tasks at work stay as they are.");
});

it("lists the proposed changes first in the body, and asks the question in the foot: its title, then Decline and Apply, the accent last", async () => {
  await show({ state: "en_cours", name: "Auth", members: [], queue: waiting, amendment: proposed });
  const body = host.querySelector("[data-mission-body]")!;
  const list = host.querySelector("[data-amendment]")!;
  // The first thing of the body while it waits, ahead of the team and the queue it changes.
  expect(body.firstElementChild).toBe(list);
  expect(host.querySelector("[data-queue]")!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  // The question is the prompt's, not the list's.
  expect(list.textContent).not.toContain("The Fleet proposes changing the waiting tasks");
  expect(list.querySelector("[data-amendment-opens]")).toBeNull();
  const prompt = foot().querySelector<HTMLElement>("[data-mission-amendment]")!;
  expect(prompt.getAttribute("role")).toBe("group");
  expect(prompt.getAttribute("aria-label")).toBe("The Fleet proposes changing the waiting tasks");
  expect(prompt.textContent).toContain("The Fleet proposes changing the waiting tasks");
  // No phase to open: no line about it.
  expect(prompt.querySelector("[data-amendment-opens]")).toBeNull();
  expect(body.contains(prompt)).toBe(false);
  const [decline, apply] = [...prompt.querySelectorAll("button")];
  expect(labelsIn(prompt)).toEqual(["Decline", "Apply the changes"]);
  expect(decline.dataset.variant).toBe("ghost");
  expect(apply.dataset.variant).toBe("default");
  expect(prompt.querySelector(".justify-end")!.contains(apply)).toBe(true);
  // Taking it away takes the list and the prompt together.
  await act(async () => button("Decline").click());
  expect(host.querySelector("[data-amendment]")).toBeNull();
  expect(host.querySelector("[data-mission-amendment]")).toBeNull();
});

it("asks no question for the changes of a mission that is not running", async () => {
  await show({ state: "terminee", summary: "Fini.", members: [], queue: waiting, amendment: proposed });
  expect(host.querySelector("[data-amendment]")).toBeNull();
  expect(host.querySelector("[data-mission-amendment]")).toBeNull();
});

it("applies the proposed changes on 'Apply the changes': the waiting tasks as proposed, the proposal gone", async () => {
  await show({ state: "en_cours", name: "Auth", members: [], queue: waiting, amendment: proposed });
  await act(async () => button("Apply the changes").click());
  const mission = missionOf(nodesStore.getState().nodes.chef);
  expect(mission?.amendment).toBeUndefined();
  expect(mission?.queue?.map((task) => task.title)).toEqual(["API", "Tests"]);
  expect(mission?.queue?.[0].brief).toBe("Do the API v2");
  expect(host.querySelector("[data-amendment]")).toBeNull();
  expect(host.querySelector("[data-queue]")?.textContent).toContain("waits for API");
  expect(button("Apply the changes")).toBeUndefined();
});

it("keeps the waiting tasks on 'Decline', and the Fleet is told", async () => {
  vi.mocked(notify).mockClear();
  await show({ state: "en_cours", name: "Auth", members: [], queue: waiting, amendment: proposed });
  await act(async () => button("Decline").click());
  expect(missionOf(nodesStore.getState().nodes.chef)?.queue).toEqual(waiting);
  expect(missionOf(nodesStore.getState().nodes.chef)?.amendment).toBeUndefined();
  expect(notify).toHaveBeenCalledWith("chef", expect.stringContaining("The user declined your amendment"));
  expect(host.querySelector("[data-amendment]")).toBeNull();
});

it("names the finished agents the Clean up click closes first, and nothing when there are none", async () => {
  await show({ state: "redaction", members: [] });
  await asksLeftovers();
  const prompt = () => host.querySelector("[data-mission-leftovers]")!.textContent ?? "";
  expect(prompt()).not.toContain("close first");
  const closing = [{ id: "t1", name: "Thor", cwd: "C:/code/proj.worktrees/alpha-thor" }, { id: "t2", name: "Storm", cwd: "C:/code/proj.worktrees/alpha-storm" }];
  await act(async () => leftoversStore.setState({ asks: { chef: { ...oneLeftover, closing } } }));
  expect(prompt()).toContain("Finished agents still in them close first: Thor, Storm.");
  // An empty list says nothing either.
  await act(async () => leftoversStore.setState({ asks: { chef: { ...oneLeftover, closing: [] } } }));
  expect(prompt()).not.toContain("close first");
  await act(async () => leftoversStore.setState({ asks: {} }));
});

it("shows the leftovers' question with what becomes of each before any click: what stays and why, the work saved, the files moved", async () => {
  await show({ state: "redaction", members: [] });
  const leftovers = {
    target: "main",
    keptFolder: "C:\\code\\proj.worktrees\\.kept",
    worktrees: [
      { name: "alpha-thor", path: "C:\\code\\proj.worktrees\\alpha-thor", branch: "dummyplane/alpha-thor", wip: true, moves: [".env", ".env.local"], moveCount: 7, gone: false },
      { name: "alpha-storm", path: "C:\\code\\proj.worktrees\\alpha-storm", branch: "dummyplane/alpha-storm", kept: "Storm is open there", wip: false, moves: [], moveCount: 0, gone: false },
    ],
    branches: [
      { name: "dummyplane/alpha", head: "a1" },
      { name: "dummyplane/alpha-hulk", head: "h1", kept: "unlanded: 1 commit not on main" },
    ],
    trash: ["web"],
    strays: ["old-copy"],
  };
  await act(async () => leftoversStore.setState({ asks: { chef: { at: 9, project: "C:/code/proj", leftovers } } }));
  const prompt = host.querySelector("[data-mission-leftovers]")!;
  const text = prompt.textContent ?? "";
  expect(text).toContain("Clean up the leftovers of past missions?");
  // In the future, as counts: what goes, what stays and why, what is put aside. The names and paths wait behind "Show details".
  expect(text).toContain("2 worktrees, 2 branches. Nothing is pushed; the running mission is untouched.");
  expect(prompt.querySelector("[data-leftovers-plan]")!.textContent).toBe(
    "Removes 1 worktree (its changes saved as a WIP commit), 1 branch already on main and 1 half-deleted folder. Keeps 1 worktree (Storm is open there) and 1 branch (unlanded: 1 commit not on main).",
  );
  expect(prompt.querySelector("[data-leftovers-details]")).toBeNull();
  expect(text).not.toContain("alpha-thor");
  expect(text).not.toContain("C:\\code");
  await act(async () => [...prompt.querySelectorAll("button")].find((b) => b.textContent === "Show details")!.click());
  const detail = prompt.querySelector("[data-leftovers-details]")!.textContent ?? "";
  // The guarantee about the files put aside waits here, not in the paragraph that was 47 words (audit 3 F-41).
  expect(detail).toContain("Files nothing makes again, and .env files, are put aside before their worktree goes.");
  expect(detail).toContain('alpha-thor: its uncommitted work is committed on dummyplane/alpha-thor first ("WIP saved at clean-up"); .env, .env.local, +5 more go to C:\\code\\proj.worktrees\\.kept\\alpha-thor first; will be removed');
  expect(detail).toContain("alpha-storm: kept: Storm is open there");
  expect(detail).toContain("dummyplane/alpha: will be deleted: its work is on main");
  expect(detail).toContain("dummyplane/alpha-hulk: kept: unlanded: 1 commit not on main");
  expect(detail).toContain("1 folder a clean-up left half-deleted: will be deleted");
  expect(detail).toContain("Not git worktrees, left as they are: old-copy");
  expect(answerLeftovers).not.toHaveBeenCalled();
  await act(async () => [...prompt.querySelectorAll("button")].find((b) => b.textContent === "Not now")!.click());
  expect(answerLeftovers).toHaveBeenCalledWith("chef", 9, false);
  // The answer says what it takes away.
  await act(async () => [...prompt.querySelectorAll("button")].find((b) => b.textContent === "Clean up 1 worktree, 1 branch, 1 folder")!.click());
  expect(answerLeftovers).toHaveBeenCalledWith("chef", 9, true);
  await act(async () => leftoversStore.setState({ asks: {} }));
});

it("has no Clean up leftovers button in any phase (the Fleet's ⋯ menu has it); its question still stands in the foot, and acts on nothing before the answer", async () => {
  vi.mocked(askLeftovers).mockClear();
  vi.mocked(answerLeftovers).mockClear();
  leftoversStore.setState({ asks: {} });
  const missions: Partial<Mission>[] = [
    { state: "redaction", members: [] },
    { state: "plan", plan: planOf65 },
    { state: "lancement", plan: planOf65 },
    { state: "en_cours", name: "Auth", members: [] },
    { state: "terminee", summary: "Fini.", members: [] },
  ];
  for (const mission of missions) {
    await show(mission);
    expect(button("Clean up leftovers")).toBeUndefined();
    expect(host.textContent).not.toContain("Clean up leftovers");
    // No question asked: no prompt either, and nothing read from the project.
    expect(host.querySelector("[data-mission-leftovers]")).toBeNull();
    // The question the Fleet asks (or the menu's row) stands in the foot, with its answers, in every phase.
    await asksLeftovers();
    const prompt = foot().querySelector("[data-mission-leftovers]")!;
    expect(prompt).not.toBeNull();
    expect(prompt.textContent).toContain("Clean up the leftovers of past missions?");
    expect(labelsIn(prompt)).toEqual(["Show details", "Not now", "Clean up 1 worktree, 1 branch"]);
    // Still no button of the old kind, and the mission's own action is not displaced.
    expect(button("Clean up leftovers")).toBeUndefined();
    await act(async () => leftoversStore.setState({ asks: {} }));
    expect(host.querySelector("[data-mission-leftovers]")).toBeNull();
    await act(async () => root.unmount());
    host.remove();
    nodesStore.setState({ nodes: {} });
  }
  expect(askLeftovers).not.toHaveBeenCalled();
  expect(answerLeftovers).not.toHaveBeenCalled();
  // Re-mounted for the afterEach that unmounts it.
  await show();
});

it("keeps the mission's own row to one action at its right: Launch on a plan, Stop while it runs, Clean up the mission once over, none in redaction", async () => {
  const cases: [Partial<Mission>, string[]][] = [
    [{ state: "redaction", members: [] }, []],
    [{ state: "plan", plan: planOf65 }, ["Discard", "Start the mission"]],
    [{ state: "lancement", plan: planOf65 }, ["Starting…"]],
    [{ state: "en_cours", name: "Auth", members: [] }, ["Stop the mission"]],
    [{ state: "terminee", summary: "Fini.", members: [] }, ["Clean up the mission"]],
  ];
  for (const [mission, labels] of cases) {
    await show(mission);
    const row = host.querySelector("[data-mission-actions]");
    expect(row ? labelsIn(row) : []).toEqual(labels);
    // At the right end, and nothing of the plan's total or the old clean-up beside it at the left.
    if (row) {
      expect(row.className).toContain("justify-end");
      expect(row.textContent).toBe(mission.state === "plan" ? "To change the plan, tell the Fleet what you wantDiscardStart the mission" : labels[0]);
    }
    await act(async () => root.unmount());
    host.remove();
    nodesStore.setState({ nodes: {} });
  }
  // Between missions the foot holds nothing at all: it is not drawn.
  await show({ state: "redaction", members: [] });
  expect(foot().childElementCount).toBe(0);
  expect(foot().className).toContain("empty:hidden");
});

it("asks every question in one shape in the foot, the mission's own row last: the title, the lines, the answers at the right end, the accent last", async () => {
  await show({ state: "en_cours", name: "Auth", members: [], queue: waiting, amendment: proposed, landing: landQuestion });
  await asksLeftovers();
  const kinds = ["mission-land", "mission-amendment", "mission-leftovers", "mission-actions"];
  expect([...foot().children].map((child) => kinds.find((kind) => child.hasAttribute(`data-${kind}`)))).toEqual(kinds);
  const answers: [string, string[]][] = [
    ["mission-land", ["Not now", "Land"]],
    ["mission-amendment", ["Decline", "Apply the changes"]],
    ["mission-leftovers", ["Not now", "Clean up 1 worktree, 1 branch"]],
  ];
  for (const [kind, labels] of answers) {
    const prompt = foot().querySelector<HTMLElement>(`[data-${kind}]`)!;
    expect(prompt.getAttribute("role")).toBe("group");
    // A title first, in the medium weight.
    expect(prompt.firstElementChild!.className).toContain("font-medium");
    // The answers are the last row's: a prompt may hold other controls above them (the leftovers' "Show details").
    const buttons = [...prompt.lastElementChild!.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(labels);
    // The accent is the last, the one before it quiet; both at the right end of one row, the prompt's last.
    expect(buttons.map((b) => b.dataset.variant === "default")).toEqual([false, true]);
    const row = buttons[0].parentElement!;
    expect(row.className).toContain("justify-end");
    expect(row.contains(buttons[1])).toBe(true);
    expect(prompt.lastElementChild).toBe(row);
  }
});

it("lifts the go-ahead above the command bar when the Fleet runs below the window (960x600 at 100 %), and lets it down in view", async () => {
  const { canvasStore, EMPTY_VIEW } = await import("@/canvas/canvasStore");
  // No layout in happy-dom: the body is 200 px tall.
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
  canvasStore.setState({ nodeRects: { chef: { x: 0, y: 0, width: 717, height: 600 } }, view: { ...EMPTY_VIEW, width: 960, height: 600, zoom: 1, scrollY: 90 } });
  await show({ state: "plan", name: "Auth", task: "Ajoute l'authentification", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }] });
  const foot = host.querySelector<HTMLElement>("[data-mission-foot]")!;
  // Where the toasts read the foot as drawn (`footInSight`): a panel carrying its Fleet's id around the foot.
  expect(host.querySelector('[data-mission="chef"] [data-mission-foot]')).toBe(foot);
  expect(foot.contains(button("Start the mission"))).toBe(true);
  expect(host.querySelector("[data-mission-body]")!.contains(foot)).toBe(false);
  // Its foot at y 690, the band over the command bar from y 532: 158 px up.
  const panel = host.querySelector<HTMLElement>("[data-mission]")!;
  expect(panel.style.paddingBottom).toBe("158px");
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, scrollY: -100 } }));
  expect(panel.style.paddingBottom).toBe("");
  height.mockRestore();
  canvasStore.setState({ nodeRects: {}, view: EMPTY_VIEW });
});

/** The prototype happy-dom keeps a layout getter on, to spy on it there. */
function holderOf(name: string): HTMLElement {
  let proto: object | null = HTMLElement.prototype;
  while (proto && !Object.getOwnPropertyDescriptor(proto, name)) proto = Object.getPrototypeOf(proto);
  return proto as HTMLElement;
}

it("ends the body where the risen foot begins: shorter by the lift, the panel padded by as much, no row under or below the foot", async () => {
  const { canvasStore, EMPTY_VIEW } = await import("@/canvas/canvasStore");
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
  // A body of 300 that holds just what it shows (it does not scroll): the stopped mission's, the plan after a small pan.
  const client = vi.spyOn(holderOf("clientHeight"), "clientHeight", "get").mockReturnValue(300);
  canvasStore.setState({ nodeRects: { chef: { x: 0, y: 0, width: 717, height: 600 } }, view: { ...EMPTY_VIEW, width: 960, height: 600, zoom: 1, scrollY: 90 } });
  await show({ state: "plan", name: "Auth", task: "Ajoute l'authentification", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }] });
  const body = host.querySelector<HTMLElement>("[data-mission-body]")!;
  const panel = host.querySelector<HTMLElement>("[data-mission]")!;
  expect(body.dataset.footLift).toBe("");
  expect(body.style.getPropertyValue("--dp-foot-lift")).toBe("158px");
  // It ends where the foot begins: its last rows scroll up to it, none shows beneath it. The panel keeps its height
  // (the lift is padding at its foot), so the terminal above does not move.
  expect(body.style.maxHeight).toBe("142px");
  expect(panel.style.paddingBottom).toBe("158px");
  // In view again: its height back, no padding.
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, scrollY: -100 } }));
  expect(body.dataset.footLift).toBeUndefined();
  expect(body.style.getPropertyValue("--dp-foot-lift")).toBe("");
  expect(body.style.maxHeight).toBe("");
  expect(panel.style.paddingBottom).toBe("");
  client.mockRestore();
  height.mockRestore();
  canvasStore.setState({ nodeRects: {}, view: EMPTY_VIEW });
});

it("takes its room from the body's height without the lift, so the lift it measures does not shrink it", async () => {
  const { canvasStore, EMPTY_VIEW } = await import("@/canvas/canvasStore");
  // What a browser reports once the body ends at the foot: 300 - 158 tall, the lift in its property.
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return 300 - (parseFloat(this.style.getPropertyValue("--dp-foot-lift")) || 0);
  });
  const client = vi.spyOn(holderOf("clientHeight"), "clientHeight", "get").mockReturnValue(300);
  canvasStore.setState({ nodeRects: { chef: { x: 0, y: 0, width: 717, height: 600 } }, view: { ...EMPTY_VIEW, width: 960, height: 600, zoom: 1, scrollY: 90 } });
  await show({ state: "plan", name: "Auth", task: "Ajoute l'authentification", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }] });
  const panel = host.querySelector<HTMLElement>("[data-mission]")!;
  const body = host.querySelector<HTMLElement>("[data-mission-body]")!;
  // Measured again after its own shortening (the resize observer's read): the same lift, not a smaller one.
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, scrollY: 91 } }));
  await act(async () => canvasStore.setState({ view: { ...canvasStore.getState().view, scrollY: 90 } }));
  expect(panel.style.paddingBottom).toBe("158px");
  expect(body.style.maxHeight).toBe("142px");
  client.mockRestore();
  height.mockRestore();
  canvasStore.setState({ nodeRects: {}, view: EMPTY_VIEW });
});

it("measures the body again at each render with the view still: the height it is held at follows what it holds", async () => {
  const { canvasStore, EMPTY_VIEW } = await import("@/canvas/canvasStore");
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
  const client = vi.spyOn(holderOf("clientHeight"), "clientHeight", "get").mockReturnValue(260);
  canvasStore.setState({ nodeRects: { chef: { x: 0, y: 0, width: 717, height: 600 } }, view: { ...EMPTY_VIEW, width: 960, height: 600, zoom: 1, scrollY: 90 } });
  await show({ state: "plan", name: "Auth", task: "Ajoute l'authentification", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }] });
  const body = host.querySelector<HTMLElement>("[data-mission-body]")!;
  expect(body.style.maxHeight).toBe("102px");
  // A longer plan arrives; the view has not moved: the body, measured without the lift, stands taller now.
  client.mockReturnValue(300);
  await act(async () => setMission("chef", { plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }, { title: "Logout", brief: "Fais le logout", agent: "Batman", budgetMin: 10 }] }));
  expect(body.style.maxHeight).toBe("142px");
  expect(body.dataset.footLift).toBe("");
  // Scrolled to its end, it stays there through the next measure: giving the height back for it does not pull it up.
  const top = vi.spyOn(holderOf("scrollTop"), "scrollTop", "get").mockReturnValue(240);
  const setTop = vi.spyOn(holderOf("scrollTop"), "scrollTop", "set");
  await act(async () => setMission("chef", { name: "Auth v2" }));
  expect(setTop).toHaveBeenLastCalledWith(240);
  setTop.mockRestore();
  top.mockRestore();
  client.mockRestore();
  height.mockRestore();
  canvasStore.setState({ nodeRects: {}, view: EMPTY_VIEW });
});

describe("a risen foot and where the body opens", () => {
  const scene = { x: 0, y: 0, width: 717, height: 600 };
  const spies: { mockRestore(): void }[] = [];
  const view = async (scrollY: number) => {
    const { canvasStore, EMPTY_VIEW } = await import("@/canvas/canvasStore");
    canvasStore.setState({ nodeRects: { chef: scene }, view: { ...EMPTY_VIEW, width: 960, height: 600, zoom: 1, scrollY } });
    return canvasStore;
  };
  beforeEach(() => {
    spies.push(vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300), vi.spyOn(holderOf("clientHeight"), "clientHeight", "get").mockReturnValue(300), vi.spyOn(holderOf("scrollHeight"), "scrollHeight", "get").mockReturnValue(500));
  });
  afterEach(async () => {
    spies.splice(0).forEach((spy) => spy.mockRestore());
    const { canvasStore, EMPTY_VIEW } = await import("@/canvas/canvasStore");
    canvasStore.setState({ nodeRects: {}, view: EMPTY_VIEW });
  });
  const running = { state: "en_cours" as const, name: "Auth", members: [] };

  it("opens a mission at work with no lane at the end of its body, where the rows it runs are, once the foot first rises", async () => {
    const setTop = vi.spyOn(holderOf("scrollTop"), "scrollTop", "set");
    spies.push(setTop);
    const store = await view(-100);
    await show(running);
    expect(setTop).not.toHaveBeenCalled();
    await act(async () => store.setState({ view: { ...store.getState().view, scrollY: 90 } }));
    expect(setTop).toHaveBeenLastCalledWith(500);
  });

  it("opens a mission with lanes on its first lane, not on its last", async () => {
    const setTop = vi.spyOn(holderOf("scrollTop"), "scrollTop", "set");
    // Its lanes stand 60 px down the body, after who runs it.
    spies.push(
      setTop,
      vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-lanes") ? 160 : 100;
      }),
    );
    const store = await view(-100);
    await show({ ...running, queue: [{ title: "Login", brief: "b", budgetMin: 10, lane: "api" }] });
    await act(async () => store.setState({ view: { ...store.getState().view, scrollY: 90 } }));
    expect(setTop).toHaveBeenLastCalledWith(60);
  });

  it("opens a plan at its top: the go-ahead in the foot is about it", async () => {
    const setTop = vi.spyOn(holderOf("scrollTop"), "scrollTop", "set");
    spies.push(setTop);
    await view(90);
    await show({ state: "plan", name: "Auth", plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }] });
    expect(setTop).toHaveBeenLastCalledWith(0);
  });

  it("takes a body at its end back to its top when changes are proposed: their list is what the foot asks about", async () => {
    const setTop = vi.spyOn(holderOf("scrollTop"), "scrollTop", "set");
    spies.push(setTop, vi.spyOn(holderOf("scrollTop"), "scrollTop", "get").mockReturnValue(200));
    await view(90);
    await show(running);
    expect(setTop).toHaveBeenLastCalledWith(200);
    await act(async () => setMission("chef", { amendment: { task: "Change it", tasks: [], at: 1 } as never }));
    expect(setTop).toHaveBeenLastCalledWith(0);
  });

  it("opens the changes proposed to a mission at their top too", async () => {
    const setTop = vi.spyOn(holderOf("scrollTop"), "scrollTop", "set");
    spies.push(setTop);
    await view(90);
    await show({ ...running, amendment: { task: "Change it", tasks: [], at: 1 } as never });
    expect(setTop).toHaveBeenLastCalledWith(0);
  });

  it("keeps a body the user scrolled where it is", async () => {
    const setTop = vi.spyOn(holderOf("scrollTop"), "scrollTop", "set");
    spies.push(setTop, vi.spyOn(holderOf("scrollTop"), "scrollTop", "get").mockReturnValue(40));
    await view(90);
    await show(running);
    expect(setTop).toHaveBeenLastCalledWith(40);
  });
});

it("shows the keyboard where it went when the status line takes it: the focus ring, inside its edges", async () => {
  await show({ state: "redaction" });
  const header = host.querySelector<HTMLElement>("header[data-mission-status]")!;
  expect(header.className).toContain("focus-visible:ring-2");
  expect(header.className).toContain("focus-visible:ring-dp-accent/70");
  expect(header.className).toContain("focus-visible:ring-inset");
});

/** Presses a button as a keyboard user does, from its focus: the answer may take the control away from under it. */
async function press(target: HTMLButtonElement) {
  target.focus();
  expect(document.activeElement).toBe(target);
  await act(async () => target.click());
  await frames();
}
const statusLine = () => host.querySelector<HTMLElement>("header[data-mission-status]")!;

it("keeps the keyboard in the panel once an answer takes its control away: the foot's first control, else the status line", async () => {
  await show({ state: "en_cours", name: "Auth", members: [], landing: landQuestion });
  // The status line is the keyboard's home: focusable by script, never by Tab, its keys kept off the canvas.
  expect(statusLine().tabIndex).toBe(-1);
  // Land and Not now: the prompt goes with its answer, the keyboard goes to what is left in the foot, Stop.
  for (const answer of ["Land", "Not now"]) {
    await act(async () => setMission("chef", { landing: landQuestion }));
    vi.mocked(answerLand).mockImplementationOnce(async () => {
      setMission("chef", { landing: undefined });
      return null;
    });
    await press(button(answer));
    expect(host.querySelector("[data-mission-land]")).toBeNull();
    expect(document.activeElement).toBe(stopButton());
    expect(foot().contains(document.activeElement)).toBe(true);
  }
  // Apply the changes and Decline: the changes' prompt goes, and the list with it.
  for (const answer of ["Apply the changes", "Decline"]) {
    await act(async () => setMission("chef", { queue: waiting, amendment: proposed }));
    await press(button(answer));
    expect(host.querySelector("[data-mission-amendment]")).toBeNull();
    expect(document.activeElement).toBe(stopButton());
  }
});

it("sends the keyboard to the status line when the answer leaves nothing to press in the foot: the leftovers' answers, and Clean up the mission", async () => {
  vi.mocked(answerLeftovers).mockImplementation(async () => void leftoversStore.setState({ asks: {} }));
  try {
    for (const answer of ["Not now", "Clean up 1 worktree, 1 branch"]) {
      await show({ state: "redaction", members: [] });
      await asksLeftovers();
      await press(button(answer));
      expect(host.querySelector("[data-mission-leftovers]")).toBeNull();
      // The foot is empty between missions: the status line has the keys, off the canvas.
      expect(document.activeElement).toBe(statusLine());
      await act(async () => root.unmount());
      host.remove();
      nodesStore.setState({ nodes: {} });
    }
    // Clean up the mission frees the Fleet: its mission is blank, its foot with it.
    vi.mocked(cleanMission).mockImplementationOnce(async () => {
      nodesStore.getState().update("chef", { mission: { ...NEW_MISSION } });
      return { removed: ["auth"], kept: [], open: [] };
    });
    await show({ state: "terminee", name: "Auth", summary: "Fini.", members: [] });
    await press(button("Clean up the mission"));
    expect(host.querySelector("[data-mission-actions]")).toBeNull();
    // A blank Fleet asks for its goal, and its field is not the Fleet the person is at here: the keyboard stays on the status line.
    expect(document.activeElement).toBe(statusLine());
  } finally {
    vi.mocked(answerLeftovers).mockImplementation(() => Promise.resolve());
  }
});

it("sends the keyboard from Launch to the status line while the team forms: the button is disabled under it", async () => {
  vi.mocked(launchMission).mockImplementationOnce(async () => setMission("chef", { state: "lancement" }));
  await show({ state: "plan", name: "Auth", plan: planOf65 });
  await press(button("Start the mission"));
  expect(button("Starting…").disabled).toBe(true);
  expect(launchMission).toHaveBeenCalledWith("chef");
  expect(document.activeElement).toBe(statusLine());
});

it("leaves the keyboard where it is when something else holds it: a field of the panel", async () => {
  await show({ state: "plan", name: "Auth", plan: planOf65 });
  await openSettings();
  const field = maxAgents()!;
  field.focus();
  expect(document.activeElement).toBe(field);
  // The answer does not move what the user is typing in.
  await act(async () => button("Start the mission").click());
  await frames();
  expect(document.activeElement).toBe(field);
});
